// Загрузки и «Входящие»: архивы, распаковка, обновления, JDownloader, Telegram, копии игр, корзина, место на диске.
// common.js — первым: он уводит журнал приложения в stderr и подменяет окружение до загрузки служб
const { nativeFetch, dbService, telegramRig, libraryRig } = require('./common.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');

test('ревизия: одна игра в двух папках — по названию или странице магазина, по цепочке; японские названия тоже', () => {
  const { duplicateGroups, pagesOf } = require('../src/utils/audit.js');
  const steam = (id) => `https://store.steampowered.com/app/${id}`;
  const rows = [
    { id: 'Starfall-Inn-1.08', title: 'Starfall Inn', link: '', size: 1 },
    { id: 'Starfall Inn v1.1', title: 'Starfall Inn v1.1', link: '', size: 2 },
    // Английская папка и японская — названия разные, страница одна
    { id: 'Lantern.Keeper.PL', title: 'Lantern Keeper', link: steam(9000001), size: 3 },
    { id: 'ランタン守り', title: 'ランタン守り', link: `${steam(9000001)}/Lantern_Keeper/`, size: 4 },
    // A и B — одна страница itch.io, B и C — один номер VNDB: все трое вместе
    { id: 'A', title: 'Some Game', link: 'https://moon-studio.itch.io/some-game' },
    { id: 'B', title: 'Other Name', link: 'https://Moon-Studio.itch.io/Some-Game/devlog/2,https://vndb.org/v123' },
    { id: 'C', title: 'Third', link: 'https://vndb.org/v123' },
    { id: '星降る宿', title: '星降る宿', link: '' },
    { id: '星降る宿 v1.1', title: '星降る宿', link: '' },
    // Короткое название — не повод; одна страница дважды в ссылках одной игры — тоже
    { id: 'ZQX', title: 'ZQX', link: '' },
    { id: 'ZQX2', title: 'ZQX', link: '' },
    { id: 'Solo', title: 'Solo Game', link: `${steam(2222222)},${steam(2222222)}` },
  ];
  const groups = duplicateGroups(rows).map((g) => [g.games.map((x) => x.id).sort().join('+'), g.why.sort().join(',')]).sort();
  assert.deepStrictEqual(groups, [
    ['A+B+C', 'page'],
    ['Lantern.Keeper.PL+ランタン守り', 'page'],
    ['Starfall Inn v1.1+Starfall-Inn-1.08', 'name'],
    ['星降る宿+星降る宿 v1.1', 'name'],
  ]);
  assert.deepStrictEqual(pagesOf({ link: 'https://moon-studio.itch.io/x, https://store.steampowered.com/app/7/Name/,https://vndb.org/V9,https://example.com/' }),
    ['itch:https://moon-studio.itch.io/x', 'steam:7', 'vndb:v9']);
});

test('ревизия: «Можно дополнить» — найденные, с пробелами, искавшиеся до улучшения поиска; сводка покрытия', () => {
  const { improvable, coverage, gapsOf, LOOKUP_IMPROVED_AT } = require('../src/utils/audit.js');
  const before = LOOKUP_IMPROVED_AT - 1000;
  const after = LOOKUP_IMPROVED_AT + 1000;
  const full = { description: 'd', developer: 'x', releaseDate: '2026', screens: '["a"]', link: 'https://moon-studio.itch.io/full,https://store.steampowered.com/app/1' };
  const rows = [
    { id: 'Full', meta_status: 'ok', meta_checked_at: before, ...full },
    { id: 'NoPage', meta_status: 'ok', meta_checked_at: before, ...full, link: 'https://example.com/no-store', size: 5 },
    { id: 'Many', meta_status: 'ok', meta_checked_at: 0, title: 'Many', link: '', description: '', developer: '', releaseDate: '', screens: '[]' },
    { id: 'Fresh', meta_status: 'ok', meta_checked_at: after, link: '' },
    { id: 'Partial', meta_status: 'partial', meta_checked_at: before, link: '' },
    { id: 'Novel', meta_status: 'ok', meta_checked_at: before, ...full, link: 'https://vndb.org/v5' },
  ];
  assert.deepStrictEqual(improvable(rows).map((g) => [g.id, g.gaps]), [
    ['Many', ['link', 'description', 'devdate', 'screens']],
    ['NoPage', ['link']],
  ], 'больше пробелов — выше; искавшиеся после улучшения и неполные — не здесь');
  assert.deepStrictEqual(gapsOf(rows[5]), [], 'страница VNDB — тоже страница');
  assert.deepStrictEqual(coverage(rows), { itch: 1, steam: 1, vndb: 1 });
});

// Сервер загрузки на временной папке: настоящие маршруты и сервис, вместо 7-Zip — подделка,
// которая «распаковывает» игру и запоминает, какой архив ей дали. restart() — как перезапуск
// сервера: новый сервис на тех же папках
async function uploadRig(t) {
  const http = require('http');
  const express = require('express');
  const { UploadService } = require('../src/services/uploads.js');
  const createUploadsRouter = require('../src/routes/uploads.js');
  const { findGameFolder } = require('../src/utils/archive.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'uploads-'));
  const rig = { dir: path.join(root, '_tmp_uploads'), gamesDir: path.join(root, 'games'), added: [], addedWith: [], refreshed: [], archives: [], hashed: [], identified: [], kept: [], identity: null, free: 1e15, entries: null, extract: null };
  await fsp.mkdir(rig.gamesDir);
  rig.restart = () => {
    rig.svc = new UploadService();
    rig.svc.setDependencies({
      dir: rig.dir, gamesDir: rig.gamesDir, inboxDir: path.join(root, '_inbox'), findGameFolder,
      addGameToDB: async (folder, dest, opts = {}) => { rig.added.push(folder); rig.addedWith.push([folder, opts]); },
      refreshGame: async (folder, dest, { archiveName, version }) => { rig.refreshed.push([folder, archiveName, ...(version ? [version] : [])]); return { version: '' }; },
      identify: async (file) => { rig.hashed.push(await fsp.readFile(file)); return rig.identity || null; },
      // Сверка с папками игр, как в server.js; корзина — своя папка (services/trash.js здесь не нужна)
      findSame: async (entries) => require('../src/utils/sameGame.js').findSame(entries, (await fsp.readdir(rig.gamesDir)).filter((n) => !n.startsWith('_')).map((id) => ({ id, size: 0 })), rig.gamesDir),
      keepSame: async (file, label) => { await fsp.mkdir(path.join(root, '_trash'), { recursive: true }); await fsp.rename(file, path.join(root, '_trash', label)); rig.kept.push(label); return true; },
      onIdentified: async (folder, hit) => { if (hit) rig.identified.push([folder, hit]); },
      tools: {
        list: async (archive, password) => (rig.list ? rig.list(password, archive) : rig.entries || [{ path: 'Game/www/index.html', size: 10, encrypted: false }]),
        extract: async (archive, out, password) => {
          rig.archives.push(await fsp.readFile(archive));
          if (rig.extract) return rig.extract(out, password, archive);
          await fsp.mkdir(path.join(out, 'Game', 'www'), { recursive: true });
          await fsp.writeFile(path.join(out, 'Game', 'www', 'index.html'), 'game');
        },
        freeSpace: async () => rig.free,
      },
    });
    rig.router = createUploadsRouter(rig.svc);
  };
  rig.restart();
  const app = express();
  app.use(express.json());
  app.use('/u', (req, res, next) => { req.person = rig.person; rig.router(req, res, next); });
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => {
    server.closeAllConnections?.();
    server.close();
    await fsp.rm(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}/u`;

  rig.call = (method, url, { json, body, type } = {}) => new Promise((resolve, reject) => {
    const data = json ? Buffer.from(JSON.stringify(json)) : body;
    const headers = { 'Content-Length': data ? data.length : 0, ...(json ? { 'Content-Type': 'application/json' } : {}), ...(type ? { 'Content-Type': type } : {}) };
    const req = http.request(`${base}${url}`, { method, headers }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text || 'null'), headers: res.headers }));
    });
    req.on('error', reject);
    req.end(data);
  });
  rig.start = (json) => rig.call('POST', '/start', { json });
  rig.chunk = (id, offset, buf) => rig.call('POST', `/chunk?id=${id}&offset=${offset}`, { body: buf });
  rig.status = async (id) => (await rig.call('GET', `/status?id=${id}`)).body;
  // Кусок, у которого ушла только часть, а дальше — тишина: телефон уснул или сменил сеть
  rig.hang = (id, offset, buf, sent) => {
    const req = http.request(`${base}/chunk?id=${id}&offset=${offset}`, { method: 'POST', headers: { 'Content-Length': buf.length } });
    req.on('error', () => {});
    req.write(buf.subarray(0, sent));
    return req;
  };
  rig.size = async (id) => (await fsp.stat(path.join(rig.dir, `${id}.archive`)).catch(() => ({ size: 0 }))).size;
  rig.until = async (cond, what) => {
    for (let i = 0; i < 250; i++) {
      if (await cond()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`не дождались: ${what}`);
  };
  return rig;
}

test('MyJDownloader: вход по подписи, ссылка — в «Захват ссылок» без автостарта; сборки не для ПК убраны, остальное — на скачивание', async (t) => {
  const http = require('http');
  const crypto = require('crypto');
  const { MyJdService, cipher } = require('../src/services/myjd.js');
  const { setSavedSecret } = require('../src/utils/secrets.js');
  const { secretOf, sign, encrypt, decrypt, sha256 } = cipher;
  const acc = { email: 'Me@Example.org', password: 'p;a=ss word', device: 'server', folder: '/mnt/mimikin/_inbox' };
  const loginSecret = secretOf(acc.email, acc.password, 'server');
  const deviceSecret = secretOf(acc.email, acc.password, 'device');
  const token = crypto.randomBytes(16).toString('hex');
  const serverToken = sha256(loginSecret, Buffer.from(token, 'hex'));
  const deviceToken = sha256(deviceSecret, Buffer.from(token, 'hex'));
  const calls = [];
  // Капча висит первые until опросов списка капч, потом её «решили» — и сбор кончается
  const jd = { collecting: false, captchas: [], accounts: [], calls: 0, until: Infinity };
  const links = [
    { uuid: 1, name: 'Game-1.0-pc.zip', availability: 'ONLINE' }, { uuid: 2, name: 'Game-1.0-mac.zip', availability: 'ONLINE' },
    { uuid: 3, name: 'Game-1.0.apk', availability: 'ONLINE' }, { uuid: 4, name: 'Game-1.0-pc.zip', availability: 'OFFLINE' },
  ];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (req.method === 'GET') {
      const query = req.url.slice(0, req.url.indexOf('&signature='));
      const key = u.pathname === '/my/connect' ? loginSecret : serverToken;
      if (sign(key, query) !== u.searchParams.get('signature')) { res.statusCode = 403; return res.end('{"type":"AUTH_FAILED"}'); }
      const body = u.pathname === '/my/connect' ? { sessiontoken: token } : { list: [{ name: 'SERVER', id: 'dev1' }] };
      return res.end(encrypt(key, JSON.stringify(body)));
    }
    let data = '';
    req.on('data', (d) => { data += d; });
    req.on('end', () => {
      const msg = JSON.parse(decrypt(deviceToken, data));
      assert.strictEqual(req.url, `/t_${token}_dev1${msg.url}`);
      calls.push([msg.url, msg.params.map((p) => (typeof p === 'string' ? JSON.parse(p) : p))]);
      const answer = { '/linkgrabberv2/addLinks': { id: 77 }, '/linkgrabberv2/queryLinks': links,
        '/linkgrabberv2/queryPackages': [{ name: 'Game', uuid: 9, saveTo: `${acc.folder}/` }, { name: 'Game', uuid: 8, saveTo: '/output' }, { name: 'Other', uuid: 7, saveTo: acc.folder }], '/linkgrabberv2/isCollecting': jd.collecting && jd.calls < jd.until,
        '/captcha/list': msg.url === '/captcha/list' && jd.calls++ < jd.until ? jd.captchas : [], '/accountsV2/listAccounts': jd.accounts }[msg.url] ?? null;
      res.end(encrypt(deviceToken, JSON.stringify({ data: answer, rid: msg.rid })));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const svc = new MyJdService();
  svc.api = `http://127.0.0.1:${server.address().port}`;
  svc.sleep = async () => {};
  // Настоящий fetch: в полном прогоне глобальный бывает ещё подменён другим тестом
  svc.fetch = nativeFetch;
  setSavedSecret('myjd', '');
  await assert.rejects(svc.send('https://mega.nz/file/abc#key', 'Game'), { reason: 'off' });
  assert.deepStrictEqual(await svc.check(JSON.stringify({ ...acc, password: 'wrong' })), { ok: false, message: 'MyJDownloader не пустил: неверный пароль', why: 'AUTH_FAILED' });
  // Неверная почта — MyJDownloader отвечает 500 с типом: это «не пустил», а не «не ответил»
  const realFetch = svc.fetch;
  svc.fetch = async () => new Response('{ "src" : "MYJD", "type" : "EMAIL_INVALID" }', { status: 500 });
  assert.deepStrictEqual(await svc.check(JSON.stringify(acc)), { ok: false, message: 'MyJDownloader не знает такую почту — проверьте адрес', why: 'EMAIL_INVALID' });
  svc.fetch = realFetch;
  assert.deepStrictEqual(await svc.check(JSON.stringify({ ...acc, device: 'laptop' })).then((r) => r.ok), false, 'нет такого устройства');
  assert.deepStrictEqual(await svc.check(JSON.stringify(acc)), { ok: true });
  setSavedSecret('myjd', JSON.stringify(acc));
  t.after(() => setSavedSecret('myjd', ''));
  assert.deepStrictEqual(await svc.send('https://mega.nz/file/abc#key', 'Game'), { found: 4, sent: 1, names: ['Game-1.0-pc.zip'], partial: false });
  // JDownloader правит имя пакета под файловую систему: «Game: Remaster» хранит как «Game; Remaster». Это тот же пакет, а другой
  // пакет с похожим именем — нет
  const rename = async (name) => {
    const call = svc.call;
    svc.call = async (a, action, params) => (action === '/linkgrabberv2/queryPackages' ? [{ name, uuid: 5, saveTo: acc.folder }] : action === '/linkgrabberv2/queryLinks' ? [{ uuid: 1, name: 'Game-1.0.zip', availability: 'ONLINE', bytesTotal: 0 }] : call.call(svc, a, action, params));
    try { return await svc.packageLinks(acc, 'Game: Remaster'); } finally { svc.call = call; }
  };
  assert.strictEqual((await rename('Game; Remaster')).length, 1);
  assert.strictEqual((await rename('Game Remaster 2')).length, 0);
  assert.deepStrictEqual(calls.find((c) => c[0] === '/linkgrabberv2/addLinks'), ['/linkgrabberv2/addLinks', [{ links: 'https://mega.nz/file/abc#key', packageName: 'Game', autostart: false, autoExtract: false, overwritePackagizerRules: true, destinationFolder: '/mnt/mimikin/_inbox' }]]);
  assert.deepStrictEqual(calls.find((c) => c[0] === '/linkgrabberv2/queryLinks')[1][0].packageUUIDs, [9], 'ссылки — из пакета с нашим именем в папке «Входящие»');
  assert.deepStrictEqual(calls.find((c) => c[0] === '/linkgrabberv2/removeLinks')[1], [[2, 3, 4], []], 'Mac, Android и недоступный — убраны');
  assert.deepStrictEqual(calls.find((c) => c[0] === '/linkgrabberv2/moveToDownloadlist')[1], [[1], []]);
  assert.ok(calls.some((c) => c[0] === '/downloadcontroller/start'));
  // Пароль архива — и JDownloader вместе со ссылками: иначе он спрашивает его окном при распаковке
  calls.length = 0;
  await svc.send('https://mega.nz/file/x#k', 'Game', '', { passwords: ['secret'] });
  assert.strictEqual(calls.find((c) => c[0] === '/linkgrabberv2/addLinks')[1][0].extractPassword, 'secret');
  // С ключом загрузки — в фоне: ответ сразу, ход — в записи загрузки. Капча: этап «ждёт капчу», ничего не отправлено и не
  // убрано; не решили за отведённое время — ошибка «капча»
  svc.captchaWaitMs = 300;
  Object.assign(jd, { collecting: true, captchas: [{ id: 5, hoster: 'mega.nz' }], calls: 0, until: Infinity });
  calls.length = 0;
  const stages = [];
  const realSave = svc.saveJob.bind(svc);
  svc.saveJob = async (job) => { if (job.stage) stages.push(job.stage); return realSave(job); };
  // Начали из Telegram — туда и скажем: ждём капчу, потом не дождались
  const staged = [];
  svc.onStage = async (job) => { staged.push([job.stage, job.error || '', job.via, job.title]); };
  assert.deepStrictEqual(await svc.send('https://mega.nz/file/abc#key', 'Game', '1', { target: 'Game_Folder', via: 'tg' }), { started: true });
  await svc.runs.get('1');
  assert.deepStrictEqual(stages, ['collect', 'captcha', 'error']);
  assert.deepStrictEqual(staged, [['captcha', '', 'tg', 'Game'], ['error', 'captcha', 'tg', 'Game']]);
  assert.deepStrictEqual((await svc.downloads()).map((j) => [j.key, j.stage, j.error, j.captcha, j.target]), [['1', 'error', 'captcha', 'mega.nz', 'Game_Folder']]);
  assert.ok(!calls.some((c) => /removeLinks|moveToDownloadlist|start/.test(c[0])));
  // Капчу решили, пока ждали, — сбор пошёл дальше сам, без второго нажатия, и архив ушёл на скачивание
  stages.length = 0;
  Object.assign(jd, { calls: 0, until: 4 });
  svc.captchaWaitMs = 60 * 1000;
  await svc.send('https://mega.nz/file/abc#key', 'Game', '1', { target: 'Game_Folder', version: '1.0' });
  await svc.runs.get('1');
  assert.deepStrictEqual(stages, ['collect', 'captcha', 'collect', 'download']);
  assert.strictEqual(staged.length, 2, 'не из Telegram — туда ничего');
  assert.deepStrictEqual(await svc.targetFor('Game-1.0-pc.zip'), { target: 'Game_Folder', version: '1.0', passwords: [] }, 'скачанный архив — обновление этой игры, версия — из окна');
  assert.strictEqual(await svc.targetFor('Other.zip'), null);
  assert.strictEqual((await svc.downloads()).find((j) => j.key === '1').retry, true, 'адрес помнит — можно повторить');
  // Уже качается — та же ссылка ещё раз (Telegram, вторая вкладка) ничего не начинает заново и ход не теряет
  calls.length = 0;
  assert.deepStrictEqual(await svc.send('https://mega.nz/file/abc#key', 'Game', '1', { target: 'Game_Folder' }), { started: true, already: true });
  assert.ok(!svc.runs.has('1') && !calls.some((c) => c[0] === '/linkgrabberv2/addLinks'));
  assert.strictEqual((await svc.loadJobs()).get('1').stage, 'download');
  await assert.rejects(svc.retry('1'), (e) => e.status === 409, 'повторить можно только вставшую');
  // Убрали крестиком посреди сбора — запись не возвращается; второе нажатие, пока собирает, второго сбора не заводит
  Object.assign(jd, { calls: 0, until: Infinity });
  svc.captchaWaitMs = 300;
  await svc.send('https://mega.nz/file/abc#key', 'Game', '1');
  const busy = svc.runs.get('1');
  assert.deepStrictEqual(await svc.send('https://mega.nz/file/abc#key', 'Game', '1'), { started: true, already: true });
  assert.strictEqual(svc.runs.get('1'), busy, 'тот же сбор');
  await svc.forgetJob('1');
  await busy;
  assert.ok(!(await svc.downloads()).some((j) => j.key === '1'), 'убранная не воскресла');
  // Готовая — уже в библиотеке: тот же архив, положенный потом руками, — новая игра, а не её обновление
  await realSave({ key: '2', stage: 'done', names: ['Done.zip'], target: 'Game_Folder' });
  assert.strictEqual(await svc.targetFor('Done.zip'), null);
  // Новая игра с паролем — не обновление, но пароль доходит до распаковки
  await realSave({ key: 'link:3', stage: 'download', names: ['Locked.rar'], target: '', passwords: ['Esan'] });
  assert.deepStrictEqual(await svc.targetFor('Locked.rar'), { target: '', version: '', passwords: ['Esan'] });
  await svc.forgetJob('link:3');
  await svc.forgetJob('2');
  // «Повторить» — то же, что в первый раз; запись без адреса — не повторить
  await realSave({ key: '3', title: 'R', stage: 'error', error: 'none', url: 'https://mega.nz/file/three#key', version: '2.0', target: 'R_Game', via: 'tg' });
  await realSave({ key: '4', title: 'Old', stage: 'error', error: 'none' });
  const resent = [];
  const realSend = svc.send;
  svc.send = async (...args) => { resent.push(args); return { started: true }; };
  assert.deepStrictEqual(await svc.retry('3'), { started: true });
  assert.deepStrictEqual(resent, [['https://mega.nz/file/three#key', 'R', '3', { version: '2.0', target: 'R_Game', via: 'tg', passwords: [], force: false }]]);
  await assert.rejects(svc.retry('4'), (e) => e.status === 404);
  svc.send = realSend;
  await svc.forgetJob('3');
  await svc.forgetJob('4');
  svc.saveJob = realSave;
  Object.assign(jd, { collecting: false, captchas: [], until: Infinity });
  // Хранится без пароля — только суммы для входа; по ним вход тот же
  const { myjdWithoutPassword } = require('../src/utils/secrets.js');
  const stored = JSON.parse(myjdWithoutPassword(JSON.stringify(acc)));
  assert.ok(!('password' in stored) && /^[0-9a-f]{64}$/.test(stored.loginSecret) && /^[0-9a-f]{64}$/.test(stored.deviceSecret));
  assert.deepStrictEqual(await svc.check(JSON.stringify(stored)), { ok: true });
  assert.deepStrictEqual(await svc.check(JSON.stringify({ ...stored, loginSecret: '0'.repeat(64) })).then((r) => r.ok), false, 'не те суммы — не пустил');
  // Нет устройства при проверке — рабочая сессия не ломается; фильтр сборок не для ПК
  await svc.check(JSON.stringify({ ...acc, device: 'laptop' }));
  assert.strictEqual(svc.session.deviceId, 'dev1');
  const { NOT_PC } = require('../src/services/myjd.js');
  assert.deepStrictEqual(['Game_mac.zip', 'Game-osx.zip', 'Game.apk', 'Machine Girl-pc.zip', 'Game-linux.zip'].map((n) => NOT_PC.test(n)), [true, true, true, false, false]);
});

test('MyJDownloader: «слишком много запросов» — пауза минуту, при повторе вдвое дольше, не дольше 15 минут; в паузу запросов нет; список загрузок говорит об этом; удачный ответ сбрасывает', async (t) => {
  const { MyJdService, cipher } = require('../src/services/myjd.js');
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const svc = new MyJdService();
  const key = Buffer.alloc(32, 7);
  let asked = 0;
  let mode = 'slow';
  svc.fetch = async () => {
    asked++;
    return mode === 'slow' ? new Response('{"src":"MYJD","type":"TOO_MANY_REQUESTS"}', { status: 500 }) : new Response(cipher.encrypt(key, '{"list":[]}'));
  };
  const ask = () => svc.server('/my/listdevices', { sessiontoken: 'x' }, key);
  const refused = (e) => e.type === 'TOO_MANY_REQUESTS' && e.reason === 'site' && /слишком много запросов/.test(e.message);

  await assert.rejects(ask(), refused);
  assert.deepStrictEqual([asked, svc.slow.until - now, svc.isSlow()], [1, 60_000, true]);
  // В паузу запрос не уходит — ни вход, ни действие на устройстве
  await assert.rejects(ask(), refused);
  await assert.rejects(svc.call({ email: 'a@b.c', password: 'p', device: 'server' }, '/captcha/list'), refused);
  assert.strictEqual(asked, 1);
  // Список загрузок отвечает, но помнит о просьбе подождать: страница покажет её словами
  svc.loadJobs = async () => new Map([['9', { thread: '9', title: 'G', stage: 'error', error: 'x' }]]);
  assert.strictEqual((await svc.downloads())[0].slow, true);
  // Пауза растёт вдвое и упирается в 15 минут
  const waits = [];
  for (let i = 0; i < 6; i++) {
    now = svc.slow.until + 1;
    await assert.rejects(ask(), refused);
    waits.push(svc.slow.wait / 1000);
  }
  assert.deepStrictEqual(waits, [120, 240, 480, 900, 900, 900]);
  // Кончилась пауза, сайт ответил — счёт сначала; следующий отказ снова с минуты
  now = svc.slow.until + 1;
  mode = 'ok';
  assert.deepStrictEqual(await ask(), { list: [] });
  assert.deepStrictEqual([svc.isSlow(), svc.slow.wait], [false, 0]);
  assert.strictEqual('slow' in (await svc.downloads())[0], false);
  mode = 'slow';
  await assert.rejects(ask(), refused);
  assert.strictEqual(svc.slow.wait, 60_000);
  // Другие отказы (неверный пароль) паузы не ставят
  const other = new MyJdService();
  other.fetch = async () => new Response('{"type":"AUTH_FAILED"}', { status: 403 });
  await assert.rejects(other.server('/my/connect', {}, key), (e) => e.reason === 'login');
  assert.strictEqual(other.isSlow(), false);
});

test('MyJDownloader: ход загрузки — скачивание с байтами, перенос, архив во «Входящих», распаковка, игра в библиотеке', async (t) => {
  const { MyJdService } = require('../src/services/myjd.js');
  const { setSavedSecret } = require('../src/utils/secrets.js');
  setSavedSecret('myjd', JSON.stringify({ email: 'me@example.org', password: 'p', device: 'server', folder: '/in' }));
  t.after(() => setSavedSecret('myjd', ''));
  const svc = new MyJdService();
  let pkgs = [];
  let meta = null;
  let inbox = [];
  svc.call = async (acc, action) => (action === '/downloadsV2/queryPackages' ? pkgs : null);
  svc.setDependencies({ file: '', uploads: { inboxStatus: async () => meta }, inbox: { files: async () => inbox } });
  await svc.saveJob({ key: '5', title: 'Game', packageName: 'Game', folder: '/in', stage: 'download', names: ['Game-1.0.7z'], started: 1 });
  const now = async () => { svc.jdCache = null; const [j] = await svc.downloads(); return j; };
  pkgs = [{ name: 'Game', saveTo: '/other', bytesLoaded: 1, bytesTotal: 2 }, { name: 'Game', saveTo: '/in/', bytesLoaded: 50, bytesTotal: 200, speed: 10, eta: 15 }];
  assert.deepStrictEqual(await now().then((j) => [j.stage, j.loaded, j.total, j.speed, j.eta, j.file]), ['download', 50, 200, 10, 15, 'Game-1.0.7z'], 'пакет — из нашей папки');
  // Имя с двоеточием JDownloader хранит с «;» — это тот же пакет, ход виден
  await svc.saveJob({ key: '6', title: 'Tail: Remaster', packageName: 'Tail: Remaster', folder: '/in', stage: 'download', names: ['Tail.rar'], started: 1 });
  pkgs = [{ name: 'Tail; Remaster', saveTo: '/in', bytesLoaded: 7, bytesTotal: 9 }];
  svc.jdCache = null;
  assert.strictEqual((await svc.downloads()).find((j) => j.key === '6').loaded, 7);
  await svc.forgetJob('6');
  pkgs = [];
  assert.strictEqual((await now()).stage, 'download', 'JDownloader не нашёл пакет — этап не меняем');
  pkgs = [{ name: 'Game', saveTo: '/in', bytesLoaded: 200, bytesTotal: 200, finished: true }];
  assert.strictEqual((await now()).stage, 'transfer');
  // Во «Входящих» — настоящий файл: старый неудачный с тем же именем (время до «Загрузить») не в счёт
  const fs = require('fs');
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'jd-in-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  inbox = [path.join(tmp, 'Game-1.0.7z')];
  fs.writeFileSync(inbox[0], 'x');
  await svc.saveJob({ key: '5', started: Date.now() + 10 * 60 * 1000 });
  assert.strictEqual((await now()).stage, 'transfer', 'архив старше нажатия — не наш');
  // Скачано, а во «Входящие» не приходит 15 минут — подсказка (где искать архив); на диск она не пишется
  assert.ok((await svc.loadJobs()).get('5').transferAt > 0 && !(await now()).stuck);
  await svc.saveJob({ key: '5', transferAt: undefined });
  await now();
  assert.ok((await svc.loadJobs()).get('5').transferAt > 0, 'запись до этой версии — отсчёт с первого опроса');
  await svc.saveJob({ key: '5', transferAt: Date.now() - 16 * 60 * 1000 });
  assert.strictEqual((await now()).stuck, true);
  assert.strictEqual((await svc.loadJobs()).get('5').stuck, undefined);
  await svc.saveJob({ key: '5', started: 1 });
  assert.deepStrictEqual(await now().then((j) => [j.stage, j.step]), ['import', 'settle']);
  meta = { state: 'processing', step: 'check' };
  assert.deepStrictEqual(await now().then((j) => [j.stage, j.step]), ['import', 'check']);
  meta = { state: 'done', game: 'Game-1.0' };
  assert.deepStrictEqual(await now().then((j) => [j.stage, j.game]), ['done', 'Game-1.0']);
  meta = { state: 'password' };
  assert.strictEqual((await now()).stage, 'done', 'готовую больше не пересчитываем');
  // Архив не распаковался: причина кодом — страница напишет её на языке человека
  await svc.forgetJob('5');
  await svc.saveJob({ key: '5', title: 'Game', packageName: 'Game', folder: '/in', stage: 'import', names: ['Game-1.0.7z'], started: 1 });
  meta = { state: 'error', error: 'Это игра на Unity', reason: 'other-engine', params: { engine: ['Unity'] } };
  assert.deepStrictEqual(await now().then((j) => [j.stage, j.reason, j.params]), ['error', 'other-engine', { engine: ['Unity'] }]);
  await svc.forgetJob('5');
  assert.deepStrictEqual(await svc.downloads(), []);
  // Записи — на диске: переживают перезапуск; сбор ссылок и ожидание капчи, прерванные перезапуском, — ошибка,
  // а не вечное ожидание (даже свежие: сбор шёл в прежнем процессе)
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'jd-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const disk = new MyJdService();
  disk.setDependencies({ file: path.join(dir, 'jd.json') });
  await Promise.all([disk.saveJob({ key: '7', title: 'A', stage: 'collect', started: 1 }), disk.saveJob({ key: '8', title: 'B', stage: 'done', started: 2 }),
    disk.saveJob({ key: '9', title: 'C', stage: 'captcha', started: 3 })]);
  const again = new MyJdService();
  again.setDependencies({ file: path.join(dir, 'jd.json') });
  const [b, a, c] = await Promise.all([again.loadJobs(), again.loadJobs()]).then(([m]) => [m.get('8'), m.get('7'), m.get('9')]);
  assert.deepStrictEqual([a.stage, a.error, b.stage, c.stage, c.error], ['error', 'stale', 'done', 'error', 'stale']);
});

test('MyJDownloader: все байты есть, а «готово» нет больше пяти минут — этап «Перенос», не вечное «Скачивание»', async (t) => {
  const { MyJdService } = require('../src/services/myjd.js');
  const { setSavedSecret } = require('../src/utils/secrets.js');
  setSavedSecret('myjd', JSON.stringify({ email: 'me@example.org', password: 'p', device: 'server', folder: '/in' }));
  t.after(() => setSavedSecret('myjd', ''));
  const svc = new MyJdService();
  svc.call = async (acc, action) => (action === '/downloadsV2/queryPackages' ? [{ name: 'Game', saveTo: '/in', bytesLoaded: 200, bytesTotal: 200 }] : null);
  svc.setDependencies({ file: '', uploads: { inboxStatus: async () => null }, inbox: { files: async () => [] } });
  // Загрузка «Добавить по ссылке» — по ключу link:… (services/downloads.js)
  const KEY = 'link:0123456789ab';
  await svc.saveJob({ key: KEY, title: 'Game', packageName: 'Game', folder: '/in', stage: 'download', names: ['Game-1.0.7z'], started: 1 });
  const now = async () => { svc.jdCache = null; const [j] = await svc.downloads(); return j; };
  assert.strictEqual((await now()).stage, 'download', 'только что набрались байты — ждём «готово»');
  svc.fullAt.set(KEY, Date.now() - 6 * 60 * 1000);
  const moved = await now();
  assert.deepStrictEqual([moved.key, moved.stage], [KEY, 'transfer']);
});

test('MyJDownloader: место — до скачивания; не влезает — ничего не скачиваем, «Скачать всё равно» шлёт; размер неизвестен — не проверяем; две загрузки разом не делят одно место', async (t) => {
  const { MyJdService } = require('../src/services/myjd.js');
  const { setSavedSecret } = require('../src/utils/secrets.js');
  setSavedSecret('myjd', JSON.stringify({ email: 'me@example.org', password: 'p', device: 'server', folder: '' }));
  t.after(() => setSavedSecret('myjd', ''));
  const rig = await uploadRig(t);
  const GB = 1024 ** 3;
  const svc = new MyJdService();
  svc.sleep = async () => {};
  let links = [];
  const calls = [];
  svc.call = async (acc, action) => {
    calls.push(action);
    return { '/linkgrabberv2/queryPackages': [{ name: 'Game', uuid: 9 }], '/linkgrabberv2/queryLinks': links, '/linkgrabberv2/isCollecting': false, '/captcha/list': [] }[action] ?? null;
  };
  // Свободное место — подменённое (rig.free), не настоящего диска; бронь JDownloader видит и загрузка из браузера
  svc.setDependencies({ file: '', uploads: rig.svc });
  rig.svc.inFlight = () => svc.inFlight();
  const moved = () => calls.filter((c) => c === '/linkgrabberv2/moveToDownloadlist').length;
  const url = 'https://mega.nz/file/abc';
  const job = async (key) => (await svc.downloads()).find((j) => j.key === key);
  const go = async (key, opts) => { await svc.send(url, 'Game', key, opts); await svc.runs.get(key); return job(key); };
  links = [{ uuid: 1, name: 'Game.zip', availability: 'ONLINE', bytesTotal: 10 * GB }, { uuid: 2, name: 'Game.zip', availability: 'ONLINE', bytesTotal: 10 * GB }];
  rig.free = 12 * GB;
  const short = await go('1');
  assert.deepStrictEqual([short.stage, short.error, short.need, short.free, short.hard, short.retry], ['error', 'space', 26 * GB, 12 * GB, false, true], 'архив и игра — 10 + 15 + 1 ГБ');
  assert.ok(!moved() && !calls.includes('/downloadcontroller/start') && !calls.includes('/linkgrabberv2/removeLinks'), 'ничего не скачано и не убрано: ссылки ждут в «Захвате ссылок»');
  await svc.retry('1');
  await svc.runs.get('1');
  assert.deepStrictEqual([(await job('1')).error, moved()], ['space', 0], '«Повторить» без места — то же');
  await svc.retry('1', { force: true });
  await svc.runs.get('1');
  assert.deepStrictEqual([(await job('1')).stage, moved(), (await svc.loadJobs()).get('1').size, await svc.forced('Game.zip')], ['download', 1, 10 * GB, true], '«Скачать всё равно» — на скачивание');
  assert.strictEqual((await rig.svc.room({ size: 1 })).reserved, 25 * GB, 'качающееся бронирует архив и игру');
  // Не влезет и сам архив — «всё равно» не помогает
  await svc.forgetJob('1');
  rig.free = 5 * GB;
  await go('2');
  await svc.retry('2', { force: true });
  await svc.runs.get('2');
  assert.deepStrictEqual([(await job('2')).error, (await job('2')).hard, moved()], ['space', true, 1]);
  await svc.forgetJob('2');
  // JDownloader не знает размер — не проверяем: защитит точная проверка на распаковке
  links = [{ uuid: 1, name: 'Game.zip', availability: 'ONLINE', bytesTotal: -1 }];
  assert.strictEqual((await go('3')).stage, 'download');
  await svc.forgetJob('3');
  // «Обновить все»: две разом — вторая видит бронь первой
  links = [{ uuid: 1, name: 'Game.zip', availability: 'ONLINE', bytesTotal: 4 * GB }];
  rig.free = 11.5 * GB;
  await Promise.all([svc.send(url, 'Game', '4'), svc.send(url, 'Game', '5')]);
  await Promise.all([svc.runs.get('4'), svc.runs.get('5')]);
  assert.deepStrictEqual([(await job('4')).stage, (await job('5')).stage, (await job('5')).error], ['download', 'error', 'space']);
  assert.strictEqual(svc.booked.size, 0, 'бронь — у записи, не в памяти');
});

test('Seedbox: ключ, который ssh2 сама не читает (бывает у 4 из 1000), не берём — создаём другой', () => {
  const { utils } = require('ssh2');
  const { newKey } = require('../src/services/seedbox.js');
  const real = utils.generateKeyPairSync;
  let calls = 0;
  // Второй ключ — заведомо читаемый: настоящий генератор сам даёт нечитаемый 4 раза из 1000, и тогда вызовов было бы три
  const readable = (...args) => { for (;;) { const p = real(...args); if (!(utils.parseKey(p.private) instanceof Error)) return p; } };
  utils.generateKeyPairSync = (...args) => (++calls === 1 ? { private: 'broken', public: 'broken' } : readable(...args));
  try {
    const pair = newKey('mimikin-test');
    assert.strictEqual(calls, 2);
    assert.ok(!(utils.parseKey(pair.private) instanceof Error));
  } finally {
    utils.generateKeyPairSync = real;
  }
});

test('Seedbox: пароль — один раз, на сервере свой ключ вместо прежнего; готовые архивы — во «Входящие» и с сервера долой, свежие и тома — нет', async (t) => {
  const fs = require('fs');
  const os = require('os');
  const { EventEmitter } = require('events');
  const { Readable, Writable } = require('stream');
  const { SeedboxService } = require('../src/services/seedbox.js');
  const { setSavedSecret } = require('../src/utils/secrets.js');
  const inbox = fs.mkdtempSync(path.join(os.tmpdir(), 'seedbox-'));
  t.after(() => { fs.rmSync(inbox, { recursive: true, force: true }); setSavedSecret('seedbox', ''); });
  const old = Date.now() / 1000 - 600;
  // Сервер в памяти: путь от домашней папки → содержимое; папки — отдельно
  const files = new Map([['.ssh/authorized_keys', { data: Buffer.from('ssh-rsa AAA me@pc\nssh-ed25519 OLD mimikin\n') }],
    ['dl/Game-1.0.7z', { data: Buffer.from('seven'), mtime: old }], ['dl/sub/Other.zip', { data: Buffer.from('zip!'), mtime: old }],
    ['dl/Fresh.7z', { data: Buffer.from('new'), mtime: Date.now() / 1000 }], ['dl/Big.part1.rar', { data: Buffer.from('v'), mtime: old }],
    ['dl/Game-1.0/www/a.png', { data: Buffer.from('png'), mtime: old }], ['dl/Game-1.0/Game.exe', { data: Buffer.from('exe'), mtime: old }],
    ['dl/Game-1.0/www/data.zip', { data: Buffer.from('data'), mtime: old }], ['dl/..', { data: Buffer.from('x'), mtime: old }],
    ['dl/.mac/Pkg/Lap.zip', { data: Buffer.from('lap'), mtime: old }], ['dl/.cache/Gone.zip', { data: Buffer.from('t'), mtime: old }]]);
  const dirs = new Set(['dl', 'dl/sub', 'dl/Game-1.0', 'dl/Game-1.0/www', 'dl/.mac', 'dl/.mac/Pkg', 'dl/.cache']);
  const logins = [];
  const sftp = {
    mkdir: (p, ...a) => { const cb = a.pop(); dirs.add(p); cb(null); },
    stat: (p, cb) => cb(dirs.has(p) || files.has(p) ? null : Object.assign(new Error('no such file'), { code: 2 }), { size: files.get(p)?.data.length ?? 0, mtime: files.get(p)?.mtime ?? old }),
    rename: (a, b, cb) => { files.set(b, files.get(a)); files.delete(a); cb(null); },
    ext_openssh_rename: (a, b, cb) => cb(new Error('not supported')),
    chmod: (p, m, cb) => cb(null),
    unlink: (p, cb) => { files.delete(p); cb(null); },
    readdir: (dir, cb) => {
      const kids = new Set([...files.keys(), ...dirs].filter((k) => k.startsWith(`${dir}/`)).map((k) => k.slice(dir.length + 1).split('/')[0]));
      cb(null, [...kids].map((name) => {
        const full = `${dir}/${name}`;
        const f = files.get(full);
        return { filename: name, attrs: { size: f?.data.length ?? 0, mtime: f?.mtime ?? old, isDirectory: () => dirs.has(full) } };
      }));
    },
    createReadStream: (p) => (files.has(p) ? Readable.from([files.get(p).data.toString('utf8')]) : Object.assign(new Readable({ read() { this.destroy(new Error('no such file')); } }))),
    createWriteStream: (p) => {
      const chunks = [];
      const w = new Writable({ write(c, e, cb) { chunks.push(Buffer.from(c)); cb(); } });
      w.on('finish', () => { files.set(p, { data: Buffer.concat(chunks) }); w.emit('close'); });
      return w;
    },
    open: (p, mode, cb) => cb(files.has(p) ? null : new Error('no such file'), { p }),
    read: (h, buf, off, len, pos, cb) => cb(null, files.get(h.p).data.copy(buf, off, pos, pos + len)),
    close: (h, cb) => cb(null),
  };
  class FakeClient extends EventEmitter {
    connect(o) {
      setImmediate(() => {
        if (!o.hostVerifier(Buffer.from(o.host === 'evil' ? 'other-key' : 'host-key'))) return this.emit('error', new Error('host key mismatch'));
        const keys = (files.get('.ssh/authorized_keys')?.data.toString() || '');
        const ok = o.password ? o.password === 'secret' : keys.includes(require('ssh2').utils.parseKey(o.privateKey).getPublicSSH().toString('base64'));
        logins.push(o.password ? 'password' : 'key');
        this.emit(ok ? 'ready' : 'error', new Error('All configured authentication methods failed'));
      });
      return this;
    }
    sftp(cb) { cb(null, sftp); }
    setNoDelay() {}
    end() {}
  }
  const box = new SeedboxService();
  box.Client = FakeClient;
  box.setDependencies({ dir: inbox });
  const cfg = { host: 'box.example', port: 22, user: 'me', folder: 'dl' };
  assert.deepStrictEqual(await box.setup(JSON.stringify({ ...cfg, password: 'wrong' })), { ok: false, message: 'Сервер не пустил: неверный логин или пароль' });
  const r = await box.setup(JSON.stringify({ ...cfg, password: 'secret', folder: 'dl/new/' }));
  assert.strictEqual(r.ok, true);
  const saved = JSON.parse(r.value);
  assert.ok(!('password' in saved) && saved.key && saved.hostKey && saved.folder === 'dl/new', 'хранится ключ, не пароль');
  assert.ok(dirs.has('dl/new'), 'папку создали');
  const keys = files.get('.ssh/authorized_keys').data.toString().trim().split('\n');
  assert.deepStrictEqual([keys.length, keys[0], keys[1], keys[2].endsWith(` mimikin-${saved.id}`)], [3, 'ssh-rsa AAA me@pc', 'ssh-ed25519 OLD mimikin', true], 'чужие ключи (и соседней установки) целы');
  // Перенастройка — свой прежний ключ заменён, а не добавлен второй
  setSavedSecret('seedbox', r.value);
  const again = JSON.parse((await box.setup(JSON.stringify({ ...cfg, password: 'secret' }))).value);
  assert.strictEqual(again.id, saved.id);
  assert.strictEqual(files.get('.ssh/authorized_keys').data.toString().trim().split('\n').length, 3);
  assert.deepStrictEqual((await box.setup(JSON.stringify({ ...cfg, password: 'secret', folder: '' }))).message, 'Укажите папку на сервере');
  assert.deepStrictEqual(logins.slice(0, 3), ['password', 'password', 'key'], 'ключ проверен сразу');
  setSavedSecret('seedbox', JSON.stringify({ ...again, folder: 'dl' }));
  fs.mkdirSync(path.join(inbox, '.mac')); // вторая установка «mac» связана (services/relay.js, hello)
  await box.pull();
  assert.deepStrictEqual(fs.readdirSync(inbox).sort(), ['.mac', 'Big.part1.rar', 'Game-1.0.7z', 'Other.zip'], 'тома — тоже: соберут «Входящие»');
  assert.deepStrictEqual(fs.readdirSync(path.join(inbox, '.mac')), ['Lap.zip'], 'архив второй установки — в её папку у себя: оттуда она заберёт сама');
  assert.ok(!files.has('dl/.mac/Pkg/Lap.zip') && files.has('dl/.cache/Gone.zip'), 'скрытая папка без связанной установки — не наша, на сервере цела');
  assert.ok(!files.has('dl/Game-1.0.7z') && !files.has('dl/sub/Other.zip'), 'забранные — с сервера долой');
  assert.ok(files.has('dl/Fresh.7z') && files.has('dl/Game-1.0/www/data.zip'), 'свежий и архив внутри распакованной игры — на месте');
  assert.deepStrictEqual([box.status().pulled, box.status().error], [4, '']);
  // Места нет — архив не качаем и на сервере не трогаем, раз в минуту — не по кругу до конца диска; освободили — забран
  files.set('dl/Huge.zip', { data: Buffer.from('huge'), mtime: old });
  let room = { ok: false, need: 9, free: 1, text: 'нужно около 9 ГБ, свободно 1 ГБ' };
  const asked = [];
  box.setDependencies({ dir: inbox, uploads: { room: async (q) => { asked.push(q); return room; } }, forced: async (name) => name === 'Forced.zip' });
  const realGet = sftp.open;
  let gets = 0;
  sftp.open = (...args) => { gets += 1; return realGet(...args); };
  await box.pull();
  assert.deepStrictEqual([gets, files.has('dl/Huge.zip'), fs.existsSync(path.join(inbox, 'Huge.zip'))], [0, true, false]);
  assert.match(box.status().error, /Ждёт места: Huge\.zip — нужно около 9 ГБ/);
  assert.deepStrictEqual(box.status().problems.map((p) => [p.reason, p.params.name]), [['pull-space', 'Huge.zip']], 'причина кодом — для «Настроек» на любом языке');
  assert.deepStrictEqual([box.status().waiting['Huge.zip'], asked[0]], [{ need: 9, free: 1 }, { size: 4, have: 0, force: false, name: 'Huge.zip' }]);
  room = { ok: true };
  await box.pull();
  assert.deepStrictEqual([gets, files.has('dl/Huge.zip'), fs.existsSync(path.join(inbox, 'Huge.zip')), box.status().error, box.status().waiting], [1, false, true, '', {}]);
  sftp.open = realGet;
  // Подменённый сервер: отпечаток другой — не подключаемся
  setSavedSecret('seedbox', JSON.stringify({ ...again, folder: 'dl', host: 'evil' }));
  await box.pull();
  assert.match(box.status().error, /host key/);
});

test('загрузка (multer 2): вложенные имена полей и огромный индекс массива не роняют сервер — ответ приходит, файл в порядке', async (t) => {
  const express = require('express');
  const { upload } = require('../src/utils/upload.js');
  // Папку для кусков загрузки создаёт запуск сервера; на чистой машине CI её ещё нет
  await fsp.mkdir(require('../src/config/index.js').UPLOAD_TMP, { recursive: true });
  const app = express();
  app.post('/up', upload.single('file'), (req, res) => { fsp.rm(req.file.path, { force: true }).finally(() => res.json({ name: req.file.originalname, fields: Object.keys(req.body).length })); });
  app.use((e, req, res, next) => res.status(400).json({ error: e.message }));
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  t.after(() => server.close());
  const send = async (fields) => {
    const form = new FormData();
    for (const [k, v] of fields) form.append(k, v);
    form.append('file', new Blob(['zip']), 'a.zip');
    const res = await fetch(`http://127.0.0.1:${server.address().port}/up`, { method: 'POST', body: form });
    return { status: res.status, body: await res.json() };
  };
  assert.deepStrictEqual(await send([['title', 'x']]), { status: 200, body: { name: 'a.zip', fields: 1 } }, 'обычная загрузка');
  const deep = await send([[`a${'[b]'.repeat(500)}`, '1']]);
  const huge = await send([['a[999999999]', '1']]);
  for (const r of [deep, huge]) assert.ok([200, 400].includes(r.status), 'ответ есть: принят или отклонён, но не завис и не упал');
});

test('«Входящие»: архив, который не принимается, — пауза 5 минут на файл и одна строка в журнал, а не новая попытка каждые полминуты', async (t) => {
  const { InboxService } = require('../src/services/inbox.js');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'inbox-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'a.zip');
  await fsp.writeFile(file, 'x');
  await fsp.utimes(file, new Date(Date.now() - 600e3), new Date(Date.now() - 600e3));
  const errors = [];
  t.mock.method(console, 'error', (...a) => { errors.push(a.join(' ')); });
  let tries = 0;
  const inbox = new InboxService();
  inbox.setDependencies({ dir, uploads: { importFile: async () => { tries += 1; throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }); } } });
  const now = Date.now();
  await inbox.scan(now);
  await inbox.scan(now + 15e3);
  assert.deepStrictEqual([tries, errors.length], [1, 1]);
  await inbox.scan(now + 30e3);
  await inbox.scan(now + 60e3);
  assert.deepStrictEqual([tries, errors.length], [1, 1], 'пауза: файл не трогаем');
  await inbox.scan(now + 6 * 60e3);
  await inbox.scan(now + 6 * 60e3 + 15e3);
  assert.deepStrictEqual([tries, errors.length], [2, 1], 'после паузы пробуем снова, а та же строка — не второй раз');
  await fsp.rm(file);
  await inbox.scan(now + 7 * 60e3);
  assert.strictEqual(inbox.cool.size, 0, 'файла нет — пометку забыли');
});

test('MyJDownloader: из собранного по ссылке — только архив самой игры: без других игр автора, модов, соцсетей и безымянных ссылок', () => {
  const { pick } = require('../src/services/myjd.js');
  // Папка файлообменника: игра на четырёх зеркалах (одно с угаданным размером), две другие игры, мод, мусор
  const game = 'Marlows_Bakery_Quest-1.0.9.7z';
  const links = [
    { uuid: 1, name: '0123456789abcdef0123456789abcdef', availability: 'ONLINE', bytesTotal: 18 },
    { uuid: 2, name: game, availability: 'ONLINE', bytesTotal: 700000000 },
    { uuid: 3, name: game, availability: 'ONLINE', bytesTotal: 699985000 },
    { uuid: 4, name: game, availability: 'ONLINE', bytesTotal: 700000000 },
    { uuid: 5, name: game, availability: 'UNKNOWN' },
    { uuid: 6, name: 'moon-studio-demo-main.zip', availability: 'ONLINE', bytesTotal: 7000000 },
    { uuid: 7, name: 'Sky_Knight_Chronicles-v1.000.7z', availability: 'ONLINE', bytesTotal: 750000000 },
    { uuid: 8, name: 'No valid account found!example', availability: 'UNKNOWN' },
    { uuid: 9, name: 'Tidewater-Quest_Collectors_Edition.7z', availability: 'ONLINE', bytesTotal: 765000000 },
    { uuid: 10, name: game, availability: 'OFFLINE', bytesTotal: 700000000 },
  ];
  assert.deepStrictEqual(pick(links, "Marlow's Bakery Quest").map((l) => l.uuid), [2, 4, 5]);
  // Название не совпало ни словом — все архивы; Linux — только когда для Windows нет; тома и Mac — нет
  const other = [{ uuid: 1, name: 'Game-pc.zip' }, { uuid: 2, name: 'Game-linux.zip' }, { uuid: 3, name: 'Game.part1.rar' }, { uuid: 4, name: 'Game-mac.zip' }];
  assert.deepStrictEqual(pick(other, 'ゲーム').map((l) => l.uuid), [1]);
  assert.deepStrictEqual(pick(other.slice(1), 'Game').map((l) => l.uuid), [2]);
  assert.deepStrictEqual(pick([{ uuid: 1, name: 'Game.exe' }], 'Game'), [], 'архива нет — send ничего не убирает');
  // Архив только томами: все тома одного набора со всех зеркал; одним файлом есть — он
  const parts = ['katfile', 'rapidgator'].flatMap((host, i) => [1, 2].map((n) => ({ uuid: i * 10 + n, name: `G-v26.10.15.part${n}.rar`, host })));
  assert.deepStrictEqual(pick([...parts, { uuid: 30, name: 'Other.part1.rar' }], '星降る宿', '26.10.15').map((l) => l.uuid), [1, 2, 11, 12]);
  assert.deepStrictEqual(pick([...parts, { uuid: 40, name: 'G.7z' }], 'G').map((l) => l.uuid), [40]);
  // Рядом и прежняя версия — берём ту, что просили (по номеру в имени), даже если старую выложили на больше зеркал
  const versions = [{ uuid: 1, name: 'Game-1.0.8.7z' }, { uuid: 2, name: 'Game-1.0.8.7z' }, { uuid: 3, name: 'Game-1.0.9.7z' }];
  assert.deepStrictEqual(pick(versions, 'Game', 'v1.0.9').map((l) => l.uuid), [3]);
  assert.deepStrictEqual(pick(versions, 'Game', '').map((l) => l.uuid), [1, 2], 'версии нет — по числу зеркал');
  assert.deepStrictEqual(pick([{ uuid: 1, name: 'Game_1_0_9.zip' }, { uuid: 2, name: 'Game_1_0_19.zip' }], 'Game', '1.0.9').map((l) => l.uuid), [1], '«1_0_9» — та же версия, «1_0_19» — нет');
  // Одна игра — один архив: тот же архив, выложенный ещё раз как «….7z.7z», не качаем вторым
  const twice = ['Clockwork_Vale-1.2.0.7z', 'Clockwork_Vale-1.2.0.7z.7z'].flatMap((name, i) => [1, 2, 3].map((n) => ({ uuid: i * 10 + n, name, bytesTotal: 641863000 - i })));
  assert.deepStrictEqual(pick(twice, 'Clockwork Vale').map((l) => l.uuid), [1, 2, 3]);
  assert.deepStrictEqual(pick(twice.slice(0, 1).concat(twice.slice(3)), 'Clockwork Vale').map((l) => l.uuid), [1], '«.7z.7z» проигрывает и на большем числе зеркал');
  // Названия нет в именах — главный тот, что на большем числе зеркал
  assert.deepStrictEqual(pick([{ uuid: 1, name: 'Mod.zip' }, { uuid: 2, name: 'RJ01.7z' }, { uuid: 3, name: 'RJ01.7z' }], 'ゲーム').map((l) => l.uuid), [2, 3]);
});

test('«Входящие»: архив томами — тома в свою папку под своими именами, распаковка с первого; не вышло — папкой в _failed', async (t) => {
  const rig = await uploadRig(t);
  const inboxDir = path.join(path.dirname(rig.dir), '_inbox');
  await fsp.mkdir(inboxDir, { recursive: true });
  const put = async (name, body) => { const p = path.join(inboxDir, name); await fsp.writeFile(p, body); return p; };
  const parts = [await put('Big_Game.part1.rar', 'vol1'), await put('Big_Game.part2.rar', 'volume2')];
  const opened = [];
  rig.list = (pw, archive) => { opened.push(archive); return [{ path: 'Game/www/index.html', size: 10, encrypted: false }]; };
  const id = await rig.svc.importFile(parts);
  // Игра добавляется раньше, чем убираются тома: ждём конца загрузки, а не только добавления
  await rig.until(async () => (await rig.svc.status(id))?.state === 'done', 'игра добавлена');
  assert.deepStrictEqual(rig.added, ['Big_Game'], 'имя папки — без «.part1»');
  assert.ok(opened.length && opened.every((a) => a === path.join(rig.dir, `${id}.parts`, 'Big_Game.part1.rar')), 'с первого тома, остальные — рядом под своими именами');
  assert.strictEqual(rig.archives[0].toString(), 'vol1');
  assert.ok(!fs.existsSync(path.join(rig.dir, `${id}.parts`)) && !parts.some((p) => fs.existsSync(p)), 'тома убраны');
  // Битый — тома не стираются, а папкой с именем архива уходят в _inbox/_failed
  rig.extract = async () => { throw new Error('битый архив'); };
  const bad = await rig.svc.importFile([await put('Bad.part1.rar', 'b1'), await put('Bad.part2.rar', 'b2')]);
  await rig.until(async () => (await rig.svc.status(bad))?.state === 'error', 'ошибка');
  const kept = fs.readdirSync(path.join(inboxDir, '_failed'));
  assert.match(kept[0], /^\d+-Bad$/);
  assert.deepStrictEqual(fs.readdirSync(path.join(inboxDir, '_failed', kept[0])).sort(), ['Bad.part1.rar', 'Bad.part2.rar']);
  // Второй том не перенёсся — первый вернулся во «Входящие», метки нет: следующий проход попробует снова
  const half = [await put('Half.part1.rar', 'h1'), await put('Half.part2.rar', 'h2')];
  const { UploadService } = require('../src/services/uploads.js');
  const hid = UploadService.idFor('Half.part1.rar', 4, `inbox${Math.floor(fs.statSync(half[0]).mtimeMs)}`);
  fs.mkdirSync(path.join(rig.dir, `${hid}.parts`, 'Half.part2.rar', 'busy'), { recursive: true }); // второй том не переименовать
  await assert.rejects(rig.svc.importFile(half));
  assert.ok(half.every((p) => fs.existsSync(p)), 'оба тома — во «Входящих»');
  assert.ok(!fs.existsSync(rig.svc.metaPath(hid)), 'метки нет');
});

test('«Входящие»: докачанный архив — в библиотеку как загруженный; недокачанный, многотомный и неудачный — нет; неудачный не стирается', async (t) => {
  const { InboxService } = require('../src/services/inbox.js');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'inbox-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const put = async (name, body = 'x', old = true) => {
    const p = path.join(dir, name);
    await fsp.mkdir(path.dirname(p), { recursive: true });
    await fsp.writeFile(p, body);
    if (old) await fsp.utimes(p, new Date(Date.now() - 120e3), new Date(Date.now() - 120e3));
    return p;
  };
  await put('a.zip');
  await put('Package/c.7z');
  await put('b.zip.part');
  await put('big.part1.rar');
  await put('big.part2.rar.part');
  await put('_failed/d.zip');
  const growing = await put('grow.rar');
  await put('fresh.zip', 'x', false);
  const taken = [];
  const inbox = new InboxService();
  inbox.setDependencies({ dir, uploads: { importFile: async (f) => { taken.push([].concat(f).map((x) => path.relative(dir, x)).join(' + ')); } } });
  await inbox.scan();
  assert.deepStrictEqual(taken, [], 'первый проход — только запоминаем');
  await fsp.appendFile(growing, 'more');
  await fsp.utimes(growing, new Date(Date.now() - 120e3), new Date(Date.now() - 100e3));
  await inbox.scan();
  assert.deepStrictEqual(taken.sort(), ['Package/c.7z', 'a.zip'], 'растущий, свежий, .part, том, пока качается следующий, и _failed — нет');
  await inbox.scan();
  assert.ok(taken.includes('grow.rar'), 'перестал расти — берём');
  // Тома: второй докачался — архив одной загрузкой, первый том первым; загрузка ждёт третий — ждём и мы
  await fsp.rm(path.join(dir, 'big.part2.rar.part'));
  await put('big.part2.rar');
  inbox.volumesOf = async (name) => (name === 'big.part1.rar' ? ['big.part1.rar', 'big.part2.rar', 'big.part3.rar'] : []);
  await inbox.scan();
  await inbox.scan();
  assert.ok(!taken.some((x) => x.includes('big')), 'JDownloader ещё качает третий том');
  inbox.volumesOf = async () => ['big.part1.rar', 'big.part2.rar'];
  await inbox.scan();
  assert.ok(taken.includes('big.part1.rar + big.part2.rar'));
  await fsp.rm(path.join(dir, 'big.part1.rar'));
  await fsp.rm(path.join(dir, 'big.part2.rar'));
  // Тома без загрузки (скопировали руками): пропуск номера — ждём; все на месте — ждём 10 минут тишины, потом берём
  inbox.volumesOf = async () => [];
  const solo = [await put('solo.part1.rar'), await put('solo.part3.rar')];
  await inbox.scan();
  await inbox.scan();
  assert.ok(!taken.some((x) => x.includes('solo')), 'нет второго тома');
  await fsp.rm(solo[1]);
  await inbox.scan();
  assert.ok(!taken.some((x) => x.includes('solo')), 'один том — может, следующий ещё в пути');
  await fsp.utimes(solo[0], new Date(Date.now() - 20 * 60e3), new Date(Date.now() - 20 * 60e3));
  await inbox.scan();
  await inbox.scan();
  assert.ok(taken.includes('solo.part1.rar'));
  await fsp.rm(solo[0]);

  // Настоящий сервис загрузки: архив переезжает из «Входящих» и становится игрой; не вышло — в _inbox/_failed
  const rig = await uploadRig(t);
  const inboxDir = path.join(path.dirname(rig.dir), '_inbox');
  await fsp.mkdir(path.join(inboxDir, 'Pkg'), { recursive: true });
  const archive = path.join(inboxDir, 'Pkg', 'Cool_Game_v1.0.zip');
  await fsp.writeFile(archive, 'zip bytes');
  await rig.svc.importFile(archive);
  await rig.until(async () => rig.added.length === 1, 'игра добавлена');
  assert.deepStrictEqual(rig.added, ['Cool_Game_v1.0']);
  assert.strictEqual(fs.existsSync(archive), false, 'из «Входящих» архив ушёл');
  // Архив «Загрузить» у своей игры — её обновлением (прежняя версия — в _old), а не второй копией;
  // игры уже нет — встаёт новой, а не пропадает
  const upd = path.join(inboxDir, 'Cool_Game_v1.1.zip');
  await fsp.writeFile(upd, 'zip bytes 2');
  await rig.svc.importFile(upd, { target: 'Cool_Game_v1.0', version: '1.1' });
  await rig.until(async () => rig.refreshed.length === 1, 'игра обновлена');
  assert.deepStrictEqual([rig.refreshed[0], rig.added.length], [['Cool_Game_v1.0', 'Cool_Game_v1.1.zip', '1.1'], 1], 'версия из темы — до библиотеки');
  const orphan = path.join(inboxDir, 'Gone_Game.zip');
  await fsp.writeFile(orphan, 'zip bytes 3');
  await rig.svc.importFile(orphan, { target: 'No_Such_Game' });
  await rig.until(async () => rig.added.length === 2, 'новой игрой');
  // Новая игра из «Загрузить»: версия темы и сама тема — в библиотеку вместе с игрой
  const moon = path.join(inboxDir, 'Moon.zip');
  await fsp.writeFile(moon, 'zip bytes 4');
  await rig.svc.importFile(moon, { version: 'v1.3', link: 'https://moon-studio.itch.io/moon' });
  await rig.until(async () => rig.added.length === 3, 'новая игра из темы');
  assert.deepStrictEqual(rig.addedWith.at(-1), ['Moon', { version: 'v1.3', link: 'https://moon-studio.itch.io/moon' }]);
  rig.extract = async () => { throw new Error('битый архив'); };
  const bad = path.join(inboxDir, 'Broken.zip');
  await fsp.writeFile(bad, 'broken');
  const id = await rig.svc.importFile(bad);
  await rig.until(async () => (await rig.svc.status(id))?.state === 'error', 'ошибка');
  const failedFiles = () => fs.readdirSync(path.join(inboxDir, '_failed'));
  assert.match(failedFiles()[0], /^\d+-Broken\.zip$/);
  assert.strictEqual(fs.readFileSync(path.join(inboxDir, '_failed', failedFiles()[0]), 'utf8'), 'broken', 'неудачный — в _failed, не стёрт');
  // Вернули из _failed (с тем же временем) — принимается заново; второй неудачный с тем же именем не затирает первый
  const back = path.join(inboxDir, 'Broken.zip');
  await fsp.rename(path.join(inboxDir, '_failed', failedFiles()[0]), back);
  const again = await rig.svc.importFile(back);
  assert.strictEqual(again, id);
  await rig.until(async () => failedFiles().length === 1 && (await rig.svc.status(id))?.state === 'error', 'снова ошибка');
  await fsp.writeFile(bad, 'broken2');
  const id2 = await rig.svc.importFile(bad);
  await rig.until(async () => (await rig.svc.status(id2))?.state === 'error' && failedFiles().length === 2, 'вторая ошибка');
  // Ждёт пароля, и его отменили — архив не пропадает, а уходит в _failed
  rig.extract = null;
  rig.list = () => { throw Object.assign(new Error('Архив под паролем'), { needPassword: true }); };
  await fsp.writeFile(path.join(inboxDir, 'Locked.zip'), 'locked');
  const locked = await rig.svc.importFile(path.join(inboxDir, 'Locked.zip'));
  await rig.until(async () => (await rig.svc.status(locked))?.state === 'password', 'ждёт пароля');
  await rig.svc.cancel(locked);
  assert.ok(failedFiles().some((f) => f.endsWith('-Locked.zip')), 'отменённый — в _failed');
  // «Загрузить» у своей игры: архив с её именем — её обновлением
  const asked = [];
  const box2 = new InboxService();
  box2.setDependencies({ dir, uploads: { importFile: async (f, opts) => { asked.push([path.basename([].concat(f)[0]), opts]); } }, targetOf: async (name) => (name === 'upd.zip' ? { target: 'My_Game', version: '1.1' } : name === 'locked.zip' ? { passwords: ['Esan'] } : null) });
  await put('upd.zip');
  await put('plain.zip');
  await put('locked.zip');
  await box2.scan();
  await box2.scan();
  assert.deepStrictEqual(asked.filter(([n]) => ['upd.zip', 'plain.zip', 'locked.zip'].includes(n)).sort(),
    [['locked.zip', { target: '', version: '', passwords: ['Esan'], link: '', ask: true }], ['plain.zip', {}], ['upd.zip', { target: 'My_Game', version: '1.1', passwords: [], link: '', ask: false }]], 'пароль со страницы — до распаковки; ask — архив из загрузки без игры: сверить с библиотекой');
});

test('«Входящие», _failed: тот же архив не приняли снова — заменяет прежний; другое содержимое, другое имя и чужие файлы не теряются', async (t) => {
  const rig = await uploadRig(t);
  const { failedName } = require('../src/services/inbox.js');
  const inboxDir = path.join(path.dirname(rig.dir), '_inbox');
  const failedDir = path.join(inboxDir, '_failed');
  await fsp.mkdir(failedDir, { recursive: true });
  rig.extract = async () => { throw new Error('битый архив'); };
  const kept = () => fs.readdirSync(failedDir).sort();
  // Положить во «Входящие» и дождаться отказа; сверка с прежними идёт после ответа — ждём и её
  const reject = async (files) => {
    const list = [];
    for (const [name, body] of files) { const p = path.join(inboxDir, name); await fsp.writeFile(p, body); list.push(p); }
    const id = await rig.svc.importFile(list.length > 1 ? list : list[0]);
    await rig.until(async () => (await rig.svc.status(id))?.state === 'error', 'отказ');
    await rig.svc.twins;
  };
  // Чужое в папке: своё имя без времени, штрихкод вместо времени, время из будущего
  const foreign = ['Game.zip', '4560123456789-Game.zip', '9999999999999-Game.zip'];
  for (const n of foreign) await fsp.writeFile(path.join(failedDir, n), 'same bytes');
  const mine = () => kept().filter((n) => !foreign.includes(n));
  await reject([['Game.zip', 'same bytes']]);
  const [first] = mine();
  await reject([['Game.zip', 'same bytes']]);
  assert.strictEqual(mine().length, 1, 'второй раз рядом не ложится');
  assert.notStrictEqual(mine()[0], first, 'остался новый');
  assert.strictEqual(await fsp.readFile(path.join(failedDir, mine()[0]), 'utf8'), 'same bytes');
  // Того же размера, но другой внутри; другого размера; то же содержимое под другим именем — все остаются
  await reject([['Game.zip', 'same bytez']]);
  await reject([['Game.zip', 'other']]);
  await reject([['Other.zip', 'same bytes']]);
  assert.deepStrictEqual(mine().map((n) => [failedName(n).name, fs.readFileSync(path.join(failedDir, n), 'utf8')]).sort(),
    [['Game.zip', 'other'], ['Game.zip', 'same bytes'], ['Game.zip', 'same bytez'], ['Other.zip', 'same bytes']]);
  // Тома: тот же набор заменяет прежний, а набор, где отличается один том, — нет
  const set = (second) => [['Set.part1.rar', 'v1'], ['Set.part2.rar', second]];
  await reject(set('v2'));
  await reject(set('v2'));
  assert.strictEqual(mine().filter((n) => n.endsWith('-Set')).length, 1);
  await reject(set('v3'));
  assert.strictEqual(mine().filter((n) => n.endsWith('-Set')).length, 2);
  assert.deepStrictEqual(kept().filter((n) => foreign.includes(n)), [...foreign].sort(), 'чужие файлы на месте');
  // Пока сверяли, новый забрали — прежний остаётся: другой копии уже может не быть
  const fresh = path.join(failedDir, `${Date.now()}-Other.zip`);
  const count = mine().length;
  await fsp.writeFile(fresh, 'same bytes');
  const lstat = fsp.lstat;
  let looked = 0;
  fsp.lstat = async (p, ...rest) => { if (p === fresh && ++looked > 1) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return lstat.call(fsp, p, ...rest); };
  try { await rig.svc.dropTwins(fresh); } finally { fsp.lstat = lstat; }
  assert.ok(looked > 1, 'после сверки новый проверен ещё раз');
  await fsp.rm(fresh);
  assert.strictEqual(mine().length, count);
  // «Место»: имя без времени, у набора — размер всех томов; новые первыми
  await fsp.writeFile(path.join(failedDir, '.hidden'), 'x');
  const list = await rig.svc.failed();
  assert.strictEqual(list.length, kept().length - 1);
  assert.strictEqual(list.find((f) => f.name === 'Other.zip').size, 10);
  assert.ok(list.filter((f) => f.name === 'Set').every((f) => f.size >= 4));
  assert.ok(list.every((f, i) => !i || list[i - 1].at >= f.at));
  // Вернули из _failed как есть, со временем в имени: игра называется своим именем, загрузка узнаётся по нему же
  const [other] = mine().filter((n) => n.endsWith('-Other.zip'));
  await fsp.rename(path.join(failedDir, other), path.join(inboxDir, other));
  rig.extract = null;
  await rig.svc.importFile(path.join(inboxDir, other));
  await rig.until(() => rig.added.length === 1, 'игра добавлена');
  assert.deepStrictEqual(rig.added, ['Other']);
  const { InboxService } = require('../src/services/inbox.js');
  const asked = [];
  const box = new InboxService();
  box.setDependencies({ dir: inboxDir, uploads: { importFile: async () => {} }, targetOf: async (name) => { asked.push(name); return null; } });
  await box.take([path.join(inboxDir, other)]);
  assert.deepStrictEqual(asked, [other, 'Other.zip']);
});

// Так называют файлы многие сайты: время загрузки, дефис, имя. Это не отметка из _failed: загрузка знает архив именно по этому имени
test('«Входящие»: имя из JDownloader начинается с 13 цифр времени — архив встаёт обновлением своей игры, а после отказа узнаётся и из _failed', async (t) => {
  const rig = await uploadRig(t);
  const { InboxService, failedName } = require('../src/services/inbox.js');
  const inboxDir = path.join(path.dirname(rig.dir), '_inbox');
  await fsp.mkdir(path.join(rig.gamesDir, 'My_Game', 'www'), { recursive: true });
  await fsp.mkdir(inboxDir, { recursive: true });
  t.mock.method(console, 'error', () => {});
  const file = '1712345678901-Game v2.zip';
  const target = { [file]: { target: 'My_Game', version: '2' } };
  const box = new InboxService();
  box.setDependencies({ dir: inboxDir, uploads: rig.svc, targetOf: async (n) => target[n] || null });
  const give = async (name) => { const p = path.join(inboxDir, name); await fsp.writeFile(p, name); await box.take([p]); };
  const ended = (state) => rig.until(async () => (await rig.svc.inboxStatus([file], 0))?.state === state, state);
  rig.extract = async () => { throw new Error('битый архив'); };
  await give(file);
  await ended('error');
  await rig.svc.twins;
  const [kept] = fs.readdirSync(path.join(inboxDir, '_failed'));
  assert.strictEqual(failedName(kept).name, file, 'в _failed — под своим именем');
  // Вернули как есть: своё время снято, а чужое — часть имени
  rig.extract = null;
  await fsp.rename(path.join(inboxDir, '_failed', kept), path.join(inboxDir, kept));
  await box.take([path.join(inboxDir, kept)]);
  await ended('done');
  assert.deepStrictEqual([rig.added, (await rig.svc.inboxStatus([file], 0)).game], [[], 'My_Game'], 'обновлена своя игра, второй нет');
  // Загрузка о себе ничего не знает (ни цели, ни версии) — игре имя без времени, а ход загрузки архив всё равно видит
  delete target[file];
  await give(file.replace('v2', 'v3'));
  await rig.until(() => rig.added.length === 1, 'игра добавлена');
  assert.deepStrictEqual([rig.added, (await rig.svc.inboxStatus([file.replace('v2', 'v3')], 0)).state], [['Game v3'], 'done']);
});

test('загрузка: куски строго подряд; повтор куска — 409 и сколько получено; целиком — игра в библиотеке', async (t) => {
  const crypto = require('crypto');
  const rig = await uploadRig(t);
  const MB = 1024 * 1024;
  const file = crypto.randomBytes(3 * MB + 123);
  const start = { name: 'Моя Игра: v1.2.zip', size: file.length, fingerprint: 'abc123' };
  const s = await rig.start(start);
  assert.deepStrictEqual([s.status, s.body.state, s.body.received], [200, 'uploading', 0]);
  const { id } = s.body;

  let r = await rig.chunk(id, 0, file.subarray(0, MB));
  assert.deepStrictEqual(r.body, { received: MB, state: 'uploading' });
  r = await rig.chunk(id, 0, file.subarray(0, MB));
  assert.deepStrictEqual([r.status, r.body.received], [409, MB], 'ответ потерялся, кусок пришёл снова — второй раз не пишем');
  r = await rig.chunk(id, 2 * MB, file.subarray(2 * MB, 3 * MB));
  assert.deepStrictEqual([r.status, r.body.received], [409, MB], 'дыр в архиве не бывает');
  r = await rig.chunk(id, MB, Buffer.alloc(file.length));
  assert.strictEqual(r.status, 413, 'за размер файла не пишем');

  const again = await rig.start(start);
  assert.deepStrictEqual([again.body.id, again.body.received], [id, MB], 'тот же файл выбран снова — та же загрузка, с того же места');
  r = await rig.chunk(id, MB, file.subarray(MB));
  assert.deepStrictEqual(r.body, { received: file.length, state: 'processing' }, 'последний кусок отвечает сразу, распаковка — в фоне');
  await rig.svc.jobs.get(id);
  const st = await rig.status(id);
  assert.deepStrictEqual([st.state, st.folder], ['done', 'Моя Игра_ v1.2']);
  assert.ok(rig.archives[0].equals(file), 'архив собран байт в байт');
  assert.deepStrictEqual(rig.added, ['Моя Игра_ v1.2']);
  assert.strictEqual(await fsp.readFile(path.join(rig.gamesDir, 'Моя Игра_ v1.2', 'index.html'), 'utf8'), 'game');
  assert.deepStrictEqual(await fsp.readdir(rig.dir), [`${id}.json`], 'архив и распакованное убраны');

  const fresh = await rig.start(start);
  assert.deepStrictEqual([fresh.body.id, fresh.body.received, fresh.body.state], [id, 0, 'uploading'], 'после готовой тот же файл — новая загрузка с нуля');
});

test('загрузка: оборванный кусок — записанное остаётся, с него и продолжаем, в том числе после перезапуска сервера', async (t) => {
  const crypto = require('crypto');
  const rig = await uploadRig(t);
  const file = crypto.randomBytes(2 * 1024 * 1024);
  const start = { name: 'Game.7z', size: file.length, fingerprint: 'f1' };
  const { id } = (await rig.start(start)).body;
  const sent = 700 * 1024;
  const req = rig.hang(id, 0, file, sent);
  await rig.until(async () => (await rig.size(id)) === sent, 'первые 700 КБ на диске');
  req.destroy();
  await rig.until(() => rig.svc.writing.size === 0, 'сервер закрыл оборванный кусок');
  assert.strictEqual((await rig.status(id)).received, sent);

  rig.restart();
  const resumed = await rig.start(start);
  assert.deepStrictEqual([resumed.body.id, resumed.body.received], [id, sent], 'после перезапуска — с 700 КБ');
  assert.strictEqual((await rig.chunk(id, sent, file.subarray(sent))).body.state, 'processing');
  await rig.svc.jobs.get(id);
  assert.ok(rig.archives[0].equals(file), 'архив собран байт в байт');
  assert.deepStrictEqual(rig.added, ['Game']);
});

test('загрузка: зависшее соединение — живое держит файл (409), молчащее уступает место новому запросу, брошенное закрывается само', async (t) => {
  const crypto = require('crypto');
  const rig = await uploadRig(t);
  // 400 мс были тоньше пауз раннера: любой сбой дольше ~350 мс между записью и вторым куском делал
  // «живого» молчащим. С запасом в секунды пауза процессора ничего не ломает
  rig.svc.takeoverMs = 3000;
  const KB = 1024;
  const file = crypto.randomBytes(1024 * KB);
  const { id } = (await rig.start({ name: 'G.zip', size: file.length, fingerprint: 'f2' })).body;
  const hung = rig.hang(id, 0, file, 100 * KB);
  let hungClosed = false;
  hung.on('close', () => { hungClosed = true; });
  await rig.until(async () => (await rig.size(id)) === 100 * KB, '100 КБ на диске');
  let r = await rig.chunk(id, 100 * KB, file.subarray(100 * KB));
  assert.deepStrictEqual([r.status, r.body.busy], [409, true], 'только что писавший запрос не перебиваем');
  await new Promise((res) => setTimeout(res, 3200));
  r = await rig.chunk(id, 100 * KB, file.subarray(100 * KB));
  assert.deepStrictEqual(r.body, { received: file.length, state: 'processing' }, 'молчавший уступил место');
  await rig.until(() => hungClosed, 'зависшее соединение закрыто');
  await rig.svc.jobs.get(id);
  assert.ok(rig.archives[0].equals(file));

  rig.svc.stallMs = 300;
  const { id: id2 } = (await rig.start({ name: 'H.zip', size: file.length, fingerprint: 'f3' })).body;
  rig.hang(id2, 0, file, 64 * KB);
  await rig.until(async () => (await rig.size(id2)) === 64 * KB, '64 КБ на диске');
  await rig.until(() => rig.svc.writing.size === 0, 'сторож закрыл брошенный кусок');
  assert.strictEqual((await rig.status(id2)).received, 64 * KB, 'записанное до обрыва осталось');
});

test('загрузка: сервер перезапустился во время распаковки — доделываем; игра уже переехала — второй раз не распаковываем', async (t) => {
  const crypto = require('crypto');
  const { UploadService } = require('../src/services/uploads.js');
  const rig = await uploadRig(t);
  const file = crypto.randomBytes(4096);
  await fsp.mkdir(rig.dir, { recursive: true });
  const put = async (name, extra = {}) => {
    const id = UploadService.idFor(name, file.length, 'f4');
    await fsp.writeFile(path.join(rig.dir, `${id}.archive`), file);
    await fsp.writeFile(path.join(rig.dir, `${id}.json`), JSON.stringify({ id, name, size: file.length, state: 'processing', ...extra }));
    return id;
  };
  const a = await put('A.zip');
  const b = await put('B.zip', { folder: 'B' });
  await fsp.mkdir(path.join(rig.gamesDir, 'B'));
  rig.restart();
  await rig.svc.recover();
  await Promise.all([...rig.svc.jobs.values()]);
  const [sa, sb] = [await rig.status(a), await rig.status(b)];
  assert.deepStrictEqual([sa.state, sa.folder, sb.state, sb.folder], ['done', 'A', 'done', 'B']);
  assert.deepStrictEqual(rig.added, ['A'], 'B уже в библиотеке — её добавила сверка при старте');
  assert.strictEqual(rig.archives.length, 1, 'распакован только A');
  assert.deepStrictEqual((await fsp.readdir(rig.dir)).sort(), [`${a}.json`, `${b}.json`].sort());
});

test('загрузка: отказы — нет места, путь наружу, не игра, архив повреждён; неудачную можно убрать из списка', async (t) => {
  const crypto = require('crypto');
  const { explain7z } = require('../src/services/uploads.js');
  const rig = await uploadRig(t);
  const file = crypto.randomBytes(2048);
  let n = 0;
  const upload = async () => {
    const { id } = (await rig.start({ name: `E${++n}.rar`, size: file.length, fingerprint: 'f5' })).body;
    await rig.chunk(id, 0, file);
    await rig.svc.jobs.get(id);
    return rig.status(id);
  };
  rig.free = 1024 ** 3;
  const full = await rig.start({ name: 'Big.zip', size: file.length, fingerprint: 'f5' });
  assert.deepStrictEqual([full.status, /места на диске/.test(full.body.error)], [507, true], 'гигабайт запаса не трогаем');
  rig.free = 1e15;

  rig.entries = [{ path: 'G/../../etc/cron.d/x', size: 5, encrypted: false }];
  assert.match((await upload()).error, /путь наружу/);
  rig.entries = null;
  rig.extract = async (out) => { await fsp.writeFile(path.join(out, 'readme.txt'), 'x'); };
  assert.match((await upload()).error, /нет игры/);
  rig.extract = async () => { throw explain7z('ERROR: CRC Failed : a.bin', 2); };
  const broken = await upload();
  assert.match(broken.error, /Архив повреждён/);

  assert.deepStrictEqual(await fsp.readdir(rig.gamesDir), [], 'в библиотеку ничего не попало');
  assert.ok((await fsp.readdir(rig.dir)).every((f) => f.endsWith('.json')), 'ни архивов, ни распакованного');
  const list = (await rig.call('GET', '/list')).body;
  assert.deepStrictEqual(list.map((x) => x.state), ['error', 'error', 'error']);
  assert.deepStrictEqual((await rig.call('POST', `/cancel?id=${broken.id}`)).body, { cancelled: true });
  assert.strictEqual((await rig.call('GET', '/list')).body.length, 2, 'убранная из списка пропала');
});

test('загрузка: место — до начала, под архив и игру (архив + 1,5 архива + 1 ГБ); «всё равно» снимает только оценку и помнится; начатые бронируют своё', async (t) => {
  const crypto = require('crypto');
  const rig = await uploadRig(t);
  const GB = 1024 ** 3;
  const file = crypto.randomBytes(4096);
  const A = file.length;
  const need = A + 1.5 * A + GB;
  const meta = { name: 'Big.zip', size: A, fingerprint: 'sp1' };
  rig.free = need - 1;
  const short = await rig.start(meta);
  assert.deepStrictEqual([short.status, short.body.reason, short.body.hard, short.body.need, short.body.free], [507, 'space', false, need, need - 1], 'архив влез бы, а с игрой — нет');
  rig.free = A + GB - 1;
  const hard = await rig.start({ ...meta, force: true });
  assert.deepStrictEqual([hard.status, hard.body.reason, hard.body.hard], [507, 'space', true], 'не влезет и архив — «всё равно» не помогает');
  rig.free = need - 1;
  const forced = await rig.start({ ...meta, force: true });
  assert.strictEqual(forced.status, 200, '«всё равно» — начинаем');
  rig.restart();
  assert.strictEqual((await rig.start(meta)).status, 200, 'продолжение после перезапуска второй раз не спрашивает');

  // Начатая загрузка бронирует остаток архива и игру: себе не мешает, вторая её видит, после отмены первой — проходит
  const { id } = forced.body;
  await rig.chunk(id, 0, file.subarray(0, 1024));
  const reserve = (A - 1024) + 1.5 * A;
  rig.free = reserve + GB;
  assert.strictEqual((await rig.start(meta)).status, 200, 'своя бронь себе не мешает');
  assert.strictEqual((await rig.svc.room({ size: 1 })).reserved, reserve);
  const other = { name: 'Other.zip', size: A, fingerprint: 'sp2' };
  rig.free = need + reserve - 1;
  const second = await rig.start(other);
  assert.deepStrictEqual([second.status, second.body.reason, second.body.free], [507, 'space', need - 1], 'вторая видит бронь первой');
  await rig.call('POST', `/cancel?id=${id}`);
  assert.strictEqual((await rig.start(other)).status, 200, 'первую отменили — место её');
});

test('загрузка: брошенная (байты не шли час) и вставшие записи JDownloader места не держат; «всё равно» — по месту на диске, без брони', async (t) => {
  const crypto = require('crypto');
  const { MyJdService } = require('../src/services/myjd.js');
  const rig = await uploadRig(t);
  const GB = 1024 ** 3;
  const HOUR = 60 * 60 * 1000;
  const file = crypto.randomBytes(4096);
  const A = file.length;
  const reserve = (A - 1024) + 1.5 * A;
  // С телефона начали архив, дошли до 1 КБ и бросили
  const big = (await rig.start({ name: 'Big.zip', size: A, fingerprint: 'ab1' })).body;
  await rig.chunk(big.id, 0, file.subarray(0, 1024));
  assert.strictEqual((await rig.svc.room({ size: 1 })).reserved, reserve, 'байты шли только что — бронь');
  const old = (Date.now() - 2 * HOUR) / 1000;
  await fsp.utimes(rig.svc.archivePath(big.id), old, old);
  const meta = JSON.parse(await fsp.readFile(rig.svc.metaPath(big.id), 'utf8'));
  await fsp.writeFile(rig.svc.metaPath(big.id), JSON.stringify({ ...meta, updatedAt: Date.now() - 2 * HOUR }));
  assert.strictEqual((await rig.svc.room({ size: 1 })).reserved, 0, 'брошенная — нет');
  rig.free = A + GB;
  assert.strictEqual((await rig.start({ name: 'Patch.zip', size: 1, fingerprint: 'ab0' })).status, 200, 'маленький архив проходит');
  rig.free = reserve + GB;
  assert.strictEqual((await rig.start({ name: 'Big.zip', size: A, fingerprint: 'ab1' })).status, 200, 'брошенную можно продолжить');
  await rig.call('POST', `/cancel?id=${big.id}`);

  // Свежая бронь съела почти всё, а на диске архив влезает — оценка не сходится, но «всё равно» пускает
  const fresh = (await rig.start({ name: 'Fresh.zip', size: A, fingerprint: 'ab2' })).body;
  await rig.chunk(fresh.id, 0, file.subarray(0, 1024));
  rig.free = reserve + GB;
  const small = { name: 'Small.zip', size: A, fingerprint: 'ab3' };
  const short = await rig.start(small);
  assert.deepStrictEqual([short.status, short.body.hard], [507, false]);
  assert.strictEqual((await rig.start({ ...small, force: true })).status, 200);
  await rig.call('POST', `/cancel?id=${fresh.id}`);

  // JDownloader: качается — бронь; пакет давно не виден (удалили в JD) — нет; скачано, а во «Входящие» не приходит
  // и никто не переносит — нет
  const jd = new MyJdService();
  jd.setDependencies({ file: '', uploads: rig.svc });
  rig.svc.inFlight = () => jd.inFlight();
  const now = Date.now();
  await jd.saveJob({ key: '1', stage: 'download', names: ['A.zip'], size: 10 * GB, started: now });
  await jd.saveJob({ key: '2', stage: 'download', names: ['B.zip'], size: 10 * GB, started: now - 7 * HOUR });
  await jd.saveJob({ key: '3', stage: 'transfer', names: ['C.zip'], size: 10 * GB, started: now - 7 * HOUR, transferAt: now - HOUR });
  const reserved = async () => (await rig.svc.room({ size: 1 })).reserved / GB;
  assert.strictEqual(await reserved(), 25, 'только идущая: 10 + 15 ГБ');
  jd.seenAt.set('2', Date.now());
  assert.strictEqual(await reserved(), 50, 'JDownloader только что показал пакет — качается');
  jd.seedbox = { state: { current: { name: 'C.zip', got: 1, total: 10 * GB } } };
  assert.strictEqual(await reserved(), 75, 'seedbox его сейчас переносит');
});

test('загрузка: не хватило места на распаковку — архив ждёт («space»), а не стирается; «Повторить» после освобождения распаковывает; из «Входящих» крестик и уборка уносят его в _inbox/_failed', async (t) => {
  const crypto = require('crypto');
  const { explain7z } = require('../src/services/uploads.js');
  const rig = await uploadRig(t);
  const file = crypto.randomBytes(2048);
  const meta = { name: 'Wait.zip', size: file.length, fingerprint: 'sp3' };
  const { id } = (await rig.start(meta)).body;
  rig.entries = [{ path: 'G/www/index.html', size: 1e15, encrypted: false }];
  await rig.chunk(id, 0, file);
  await rig.svc.jobs.get(id);
  const st = await rig.status(id);
  assert.deepStrictEqual([st.state, st.need > 1e15, st.free, /места для распаковки/.test(st.error)], ['space', true, 1e15, true]);
  assert.strictEqual(await rig.size(id), file.length, 'архив цел');
  assert.deepStrictEqual((await rig.call('GET', '/list')).body.map((u) => [u.state, u.need > 1e15, u.free]), [['space', true, 1e15]]);
  assert.strictEqual((await rig.start(meta)).body.state, 'space', 'тот же файл ещё раз — та же ждущая загрузка');
  assert.strictEqual((await rig.svc.room({ size: 1 })).reserved, 0, 'ждущая места не бронирует: она и так ждёт «Повторить», а бронь не пускала бы ничего');
  // Место освободили — «Повторить»: распаковка с начала
  rig.entries = null;
  assert.strictEqual((await rig.call('POST', `/retry?id=${id}`)).status, 200);
  await rig.svc.jobs.get(id);
  assert.strictEqual((await rig.status(id)).state, 'done');
  assert.deepStrictEqual(rig.added, ['Wait']);
  assert.strictEqual((await rig.call('POST', `/retry?id=${id}`)).status, 409, 'не ждёт места — нечего повторять');
  // 7-Zip упёрся в диск посреди распаковки — тоже ждёт; распакованное наполовину убрано
  rig.extract = async (out) => {
    await fsp.writeFile(path.join(out, 'half.bin'), 'x');
    throw Object.assign(explain7z('ERROR: No space left on device', 2), { space: true });
  };
  const late = (await rig.start({ ...meta, fingerprint: 'sp4' })).body.id;
  await rig.chunk(late, 0, file);
  await rig.svc.jobs.get(late);
  assert.deepStrictEqual([(await rig.status(late)).state, (await rig.status(late)).need > 0], ['space', true]);
  assert.ok(!(await fsp.readdir(rig.dir)).some((f) => f.startsWith('ext_')), 'распакованное наполовину — долой');
  rig.extract = null;

  // Из «Входящих»: крестик — архив в _inbox/_failed, а не в никуда
  const inboxDir = path.join(path.dirname(rig.dir), '_inbox');
  await fsp.mkdir(inboxDir, { recursive: true });
  const failed = () => fs.readdirSync(path.join(inboxDir, '_failed'));
  const put = async (name, mtime = new Date()) => { const p = path.join(inboxDir, name); await fsp.writeFile(p, name); await fsp.utimes(p, mtime, mtime); return p; };
  rig.entries = [{ path: 'G/www/index.html', size: 1e15, encrypted: false }];
  const a = await rig.svc.importFile(await put('InA.zip'));
  await rig.until(async () => (await rig.svc.status(a)).state === 'space', 'ждёт места');
  await rig.svc.cancel(a);
  assert.ok(failed().some((f) => f.endsWith('-InA.zip')), 'отменённый — в _failed');
  // Уборка: архив из «Входящих» хранит прежнее время — его не в счёт, ждущий живёт сутки по своей метке, потом — в _failed
  const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  const b = await rig.svc.importFile(await put('InB.zip', old));
  await rig.until(async () => (await rig.svc.status(b)).state === 'space', 'ждёт места');
  await fsp.writeFile(path.join(rig.dir, 'stray.tmp'), 'x');
  await fsp.utimes(path.join(rig.dir, 'stray.tmp'), old, old);
  await rig.svc.cleanup();
  assert.strictEqual((await rig.svc.status(b)).state, 'space', 'метка свежая — ждёт дальше, хоть архив и старый');
  assert.ok(!fs.existsSync(path.join(rig.dir, 'stray.tmp')), 'прочее старое — долой');
  await fsp.utimes(rig.svc.metaPath(b), old, old);
  await rig.svc.cleanup();
  assert.ok(failed().some((f) => f.endsWith('-InB.zip')), 'сутки прошли — в _failed, не стёрт');
  assert.ok(!fs.existsSync(rig.svc.metaPath(b)));

  // «Входящие» на другом диске, и он полон: архив — единственная копия — остаётся на месте, сколько бы раз ни пробовали, и без обрывков в _failed
  t.mock.method(console, 'error', () => {});
  const c = await rig.svc.importFile(await put('InC.zip'));
  await rig.until(async () => (await rig.svc.status(c)).state === 'space', 'ждёт места');
  const { rename } = fsp;
  const far = t.mock.method(fsp, 'rename', async (from, to) => { if (String(to).includes('_failed') && !String(from).includes('_failed')) throw Object.assign(new Error('другой диск'), { code: 'EXDEV' }); return rename.call(fsp, from, to); });
  const full = t.mock.method(fsp, 'cp', async (from, to) => { await fsp.writeFile(to, 'In'); throw Object.assign(new Error('места нет'), { code: 'ENOSPC' }); });
  const left = () => fs.readdirSync(path.join(inboxDir, '_failed')).filter((f) => f.startsWith('.'));
  const there = () => [fs.existsSync(rig.svc.archivePath(c)) && fs.readFileSync(rig.svc.archivePath(c), 'utf8'), fs.existsSync(rig.svc.metaPath(c)), failed().some((f) => f.endsWith('-InC.zip'))];
  assert.deepStrictEqual(await rig.svc.cancel(c), { cancelled: false, reason: 'inbox-move' });
  assert.deepStrictEqual([there(), left()], [['InC.zip', true, false], []]);
  assert.deepStrictEqual([(await rig.svc.status(c)).state, (await rig.svc.status(c)).reason], ['error', 'inbox-move'], 'отменили — своё место в очереди не ждёт');
  for (let k = 0; k < 2; k++) {
    for (const f of [rig.svc.metaPath(c), rig.svc.archivePath(c)]) if (fs.existsSync(f)) await fsp.utimes(f, old, old);
    await rig.svc.cleanup();
    assert.deepStrictEqual(there(), ['InC.zip', true, false], `уборка ${k + 1}`);
  }
  // Свободно меньше архива с запасом — копию и не начинаем: недописанная каждый час забивала бы диск, на который качает JDownloader
  const tries = full.mock.callCount();
  assert.ok(tries > 0);
  const { free } = rig;
  rig.free = 1024 ** 3;
  await fsp.utimes(rig.svc.metaPath(c), old, old);
  await rig.svc.cleanup();
  assert.deepStrictEqual([there(), full.mock.callCount()], [['InC.zip', true, false], tries]);
  rig.free = free;
  // Место освободили — следующая уборка уносит. Копия растёт под скрытым именем: остановят сервер — обрывок не примут за архив; прежний стёрт
  full.mock.restore();
  await fsp.writeFile(path.join(inboxDir, '_failed', `.${c}.part`), 'обрывок');
  const { cp } = fsp;
  const copy = t.mock.method(fsp, 'cp', async (from, to, ...rest) => { assert.ok(path.basename(to).startsWith('.') && !fs.existsSync(to)); return cp.call(fsp, from, to, ...rest); });
  await rig.svc.cleanup();
  assert.deepStrictEqual([there(), left(), copy.mock.callCount()], [[false, false, true], [], 1]);
  copy.mock.restore();

  // «Скрыть» дважды, пока копия идёт: перенос один, архив целый и единственный
  await fsp.writeFile(path.join(inboxDir, 'Twice.zip'), 'архив целиком');
  const w = await rig.svc.importFile(path.join(inboxDir, 'Twice.zip'));
  await rig.until(async () => (await rig.svc.status(w)).state === 'space', 'ждёт места');
  // Копия стоит, пока до переноса не дошло и второе «Скрыть»: по часам занятая машина не успевала
  let release;
  const held = new Promise((r) => { release = r; });
  const slow = t.mock.method(fsp, 'cp', async (from, to, ...rest) => { await fsp.writeFile(to, 'архив'); await held; return cp.call(fsp, from, to, ...rest); });
  await rig.svc.writeMeta({ ...(await rig.svc.readMeta(w)), state: 'processing' });
  const first = rig.svc.cancel(w);
  await rig.until(() => slow.mock.callCount() === 1, 'копия идёт');
  await rig.svc.status(w);
  assert.strictEqual(rig.svc.jobs.has(w), false, 'спросили состояние посреди переноса — распаковка отменённого не началась');
  // Копия ещё идёт, а архив уже неудачный: «Повторить», пароль, срок вопроса и перезапуск распаковку отменённого не начнут
  assert.deepStrictEqual([(await rig.svc.readMeta(w)).state, (await rig.svc.readMeta(w)).reason], ['error', 'inbox-move']);
  const keep = t.mock.method(rig.svc, 'keepInbox');
  const second = rig.svc.cancel(w);
  await rig.until(() => keep.mock.callCount() === 1, 'второе «Скрыть» дошло до переноса');
  release();
  assert.deepStrictEqual(await Promise.all([first, second]), [{ cancelled: true }, { cancelled: true }]);
  assert.deepStrictEqual([slow.mock.callCount(), failed().filter((f) => f.endsWith('-Twice.zip')).map((f) => fs.readFileSync(path.join(inboxDir, '_failed', f), 'utf8')), left()], [1, ['архив целиком'], []]);
  slow.mock.restore();
  far.mock.restore();

  // Два архива с одним именем, убранные в одну миллисекунду, — оба в _failed
  const now = Date.now();
  const twins = [];
  for (const k of [1, 2]) { await fsp.writeFile(path.join(inboxDir, 'Same.zip'), `архив ${k}`); await fsp.utimes(path.join(inboxDir, 'Same.zip'), now / 1000 + k, now / 1000 + k); twins.push(await rig.svc.importFile(path.join(inboxDir, 'Same.zip'))); }
  for (const id of twins) await rig.until(async () => (await rig.svc.status(id)).state === 'space', 'ждёт места');
  const clock = t.mock.method(Date, 'now', () => now);
  for (const id of twins) await rig.svc.cancel(id);
  clock.mock.restore();
  await rig.svc.twins;
  assert.deepStrictEqual(failed().filter((f) => f.endsWith('-Same.zip')).map((f) => fs.readFileSync(path.join(inboxDir, '_failed', f), 'utf8')).sort(), ['архив 1', 'архив 2']);
});

test('«Входящие»: отменённый архив не перенести — остаётся неудачным с причиной: ни вопрос, ни распаковка не оживают после перезапуска, места он не держит', async (t) => {
  const rig = await uploadRig(t);
  const inboxDir = path.join(path.dirname(rig.dir), '_inbox');
  for (const d of [inboxDir, rig.dir]) await fsp.mkdir(d, { recursive: true });
  t.mock.method(console, 'error', () => {});
  const { rename } = fsp;
  t.mock.method(fsp, 'rename', async (from, to) => { if (String(to).includes('_failed')) throw Object.assign(new Error('только чтение'), { code: 'EROFS' }); return rename.call(fsp, from, to); });
  const seen = [];
  t.mock.method(rig.svc, 'finalize', (id) => { seen.push(id); });
  for (const state of ['match', 'password', 'processing']) {
    const id = require('crypto').randomBytes(16).toString('hex');
    await fsp.writeFile(rig.svc.archivePath(id), 'архив');
    await rig.svc.writeMeta({ id, name: `${state}.zip`, size: 10, state, inbox: true, createdAt: Date.now(), ...(state === 'match' ? { match: { id: 'X', title: 'X' } } : {}) });
    assert.deepStrictEqual(await rig.svc.cancel(id), { cancelled: false, reason: 'inbox-move' });
    const [item] = (await rig.svc.list()).filter((u) => u.id === id);
    assert.deepStrictEqual([item.state, item.reason, item.match], ['error', 'inbox-move', undefined], state);
  }
  assert.strictEqual(await rig.svc.reserved(), 0, 'бронь снята');
  await rig.svc.recover();
  assert.deepStrictEqual([seen, rig.svc.matchTimers.size], [[], 0]);
});

test('загрузка: архив с паролем ждёт пароля; не тот — спрашиваем снова, верный — распаковываем; пароль нигде не остаётся', async (t) => {
  const crypto = require('crypto');
  const rig = await uploadRig(t);
  const logged = [];
  t.mock.method(console, 'log', (...args) => { logged.push(args.join(' ')); });
  const file = crypto.randomBytes(4096);
  const tried = [];
  const refuse = () => Object.assign(new Error('Архив под паролем'), { password: true });
  const unpack = async (out) => {
    await fsp.mkdir(path.join(out, 'G', 'www'), { recursive: true });
    await fsp.writeFile(path.join(out, 'G', 'www', 'index.html'), 'game');
  };
  // Зашифрованы файлы: список виден, распаковка — только с верным паролем
  rig.entries = [{ path: 'G/www/index.html', size: 5, encrypted: true }];
  rig.extract = async (out, password) => {
    tried.push(password);
    await fsp.writeFile(path.join(out, 'garbage'), '');
    if (password !== 'секрет-123') throw refuse();
    await unpack(out);
  };
  const start = { name: 'Locked.7z', size: file.length, fingerprint: 'pw1' };
  const { id } = (await rig.start(start)).body;
  await rig.chunk(id, 0, file);
  await rig.svc.jobs.get(id);
  let st = await rig.status(id);
  assert.deepStrictEqual([st.state, st.error], ['password', '']);
  assert.strictEqual(await rig.size(id), file.length, 'архив ждёт пароля на сервере');
  assert.deepStrictEqual(tried, [], 'без пароля даже не распаковываем');
  assert.strictEqual((await rig.start(start)).body.state, 'password', 'тот же файл снова — тот же архив, ждущий пароля');
  assert.deepStrictEqual((await rig.call('GET', '/list')).body.map((u) => u.state), ['password'], 'видно и после перезагрузки страницы');

  assert.strictEqual((await rig.call('POST', `/password?id=${id}`, { json: { password: '' } })).status, 400);
  assert.strictEqual((await rig.call('POST', `/password?id=${id}`, { json: { password: 'не тот' } })).status, 200);
  await rig.svc.jobs.get(id);
  st = await rig.status(id);
  assert.deepStrictEqual([st.state, st.error], ['password', 'Неверный пароль']);
  assert.ok(!(await fsp.readdir(rig.dir)).some((f) => f.startsWith('ext_')), 'пустые файлы от неверного пароля убраны');
  assert.strictEqual((await rig.call('POST', `/password?id=${id}`, { json: { password: 'секрет-123' } })).status, 200);
  await rig.svc.jobs.get(id);
  st = await rig.status(id);
  assert.deepStrictEqual([st.state, st.folder], ['done', 'Locked']);
  assert.deepStrictEqual(tried, ['не тот', 'секрет-123']);
  assert.strictEqual((await rig.call('POST', `/password?id=${id}`, { json: { password: 'x' } })).status, 409, 'готовый архив пароля не ждёт');

  // Зашифрован и список файлов: без верного пароля архив не открывается вовсе
  rig.extract = async (out) => unpack(out);
  rig.list = (password) => {
    if (password !== 'k') throw refuse();
    return [{ path: 'H/www/index.html', size: 5, encrypted: true }];
  };
  const hidden = { name: 'Hidden.7z', size: file.length, fingerprint: 'pw2' };
  const { id: id2 } = (await rig.start(hidden)).body;
  await rig.chunk(id2, 0, file);
  await rig.svc.jobs.get(id2);
  assert.strictEqual((await rig.status(id2)).state, 'password');
  await rig.call('POST', `/password?id=${id2}`, { json: { password: 'k' } });
  await rig.svc.jobs.get(id2);
  assert.strictEqual((await rig.status(id2)).state, 'done');

  assert.strictEqual(rig.svc.passwords.size, 0, 'после распаковки пароль не держим');
  const metas = await Promise.all((await fsp.readdir(rig.dir)).map((f) => fsp.readFile(path.join(rig.dir, f), 'utf8')));
  assert.ok(![...metas, ...logged].some((x) => /секрет|не тот/.test(x)), 'пароль — ни в файлах состояния, ни в журнале');
});

test('загрузка: игра во вложенном архиве — самый большой первым, многотомный с первого тома, с тем же паролем, не глубже трёх уровней', async (t) => {
  const crypto = require('crypto');
  const rig = await uploadRig(t);
  const file = crypto.randomBytes(2048);
  const opened = [];
  const name = (archive) => (archive.endsWith('.archive') ? 'загрузка' : path.basename(archive));
  // Внешний архив: readme, саундтрек поменьше и игра в многотомном rar под паролем
  rig.extract = async (out, password, archive) => {
    opened.push(name(archive));
    if (archive.endsWith('.archive')) {
      await fsp.writeFile(path.join(out, 'readme.txt'), 'x');
      await fsp.writeFile(path.join(out, 'OST.zip'), Buffer.alloc(100));
      await fsp.mkdir(path.join(out, 'Game'));
      await fsp.writeFile(path.join(out, 'Game', 'Game.part1.rar'), Buffer.alloc(1000));
      await fsp.writeFile(path.join(out, 'Game', 'Game.part2.rar'), Buffer.alloc(1000));
      return;
    }
    if (password !== 'pw') throw Object.assign(new Error('Архив под паролем'), { password: true });
    await fsp.mkdir(path.join(out, 'Game', 'www'), { recursive: true });
    await fsp.writeFile(path.join(out, 'Game', 'www', 'index.html'), 'game');
  };
  const { id } = (await rig.start({ name: 'Double.zip', size: file.length, fingerprint: 'n1' })).body;
  await rig.chunk(id, 0, file);
  await rig.svc.jobs.get(id);
  assert.strictEqual((await rig.status(id)).state, 'password', 'вложенный архив под паролем — спрашиваем пароль');
  await rig.call('POST', `/password?id=${id}`, { json: { password: 'pw' } });
  await rig.svc.jobs.get(id);
  const st = await rig.status(id);
  assert.deepStrictEqual([st.state, st.folder], ['done', 'Double']);
  assert.deepStrictEqual(opened, ['загрузка', 'Game.part1.rar', 'загрузка', 'Game.part1.rar'], 'самый большой первым, со второго тома не начинаем, саундтрек не трогаем');
  assert.strictEqual(await fsp.readFile(path.join(rig.gamesDir, 'Double', 'index.html'), 'utf8'), 'game');
  assert.deepStrictEqual(await fsp.readdir(rig.dir), [`${id}.json`], 'распакованное и вложенные архивы убраны');

  // Архив в архиве в архиве… — дальше третьего уровня не идём
  opened.length = 0;
  rig.extract = async (out, password, archive) => {
    opened.push(name(archive));
    await fsp.writeFile(path.join(out, 'deeper.zip'), Buffer.alloc(10));
  };
  const { id: id2 } = (await rig.start({ name: 'Matryoshka.zip', size: file.length, fingerprint: 'n2' })).body;
  await rig.chunk(id2, 0, file);
  await rig.svc.jobs.get(id2);
  assert.match((await rig.status(id2)).error, /во вложенных архивах тоже/);
  assert.deepStrictEqual(opened, ['загрузка', 'deeper.zip', 'deeper.zip', 'deeper.zip']);
});

test('загрузка: новая версия игры из библиотеки — та же папка, прежняя уезжает в _old, новой игры не появляется', async (t) => {
  const crypto = require('crypto');
  const rig = await uploadRig(t);
  const game = path.join(rig.gamesDir, 'Ironhold_Keep_ver2.4');
  await fsp.mkdir(game);
  await fsp.writeFile(path.join(game, 'index.html'), 'v2.4');
  await fsp.symlink(game, path.join(rig.gamesDir, 'Linked'));
  // Игру, которую не обновить, видно сразу — до гигабайтов загрузки
  const refused = async (target) => (await rig.start({ name: 'x.zip', size: 10, fingerprint: 'a', target })).status;
  assert.deepStrictEqual([await refused('Nope'), await refused('Linked'), await refused('../etc'), await refused('_saves')], [404, 403, 400, 400]);

  const file = crypto.randomBytes(4096);
  const start = { name: 'Ironhold_Keep_ver2.4.2.33.zip', size: file.length, fingerprint: 'u1', target: 'Ironhold_Keep_ver2.4' };
  const { id } = (await rig.start(start)).body;
  const { target, ...asNew } = start;
  assert.notStrictEqual(id, (await rig.start(asNew)).body.id, `тот же архив новой игрой — другая загрузка (${target})`);
  await rig.chunk(id, 0, file);
  await rig.svc.jobs.get(id);
  const st = await rig.status(id);
  assert.deepStrictEqual([st.state, st.folder, st.target], ['done', 'Ironhold_Keep_ver2.4', 'Ironhold_Keep_ver2.4']);
  assert.strictEqual(await fsp.readFile(path.join(game, 'index.html'), 'utf8'), 'game', 'в папке игры — новая версия');
  const old = path.join(rig.gamesDir, '_old', 'Ironhold_Keep_ver2.4');
  const stamps = await fsp.readdir(old);
  assert.strictEqual(stamps.length, 1);
  assert.strictEqual(await fsp.readFile(path.join(old, stamps[0], 'index.html'), 'utf8'), 'v2.4', 'прежняя — в _old, не в корзине');
  assert.deepStrictEqual(rig.added, [], 'новой игры не появилось');
  assert.deepStrictEqual(rig.refreshed, [['Ironhold_Keep_ver2.4', 'Ironhold_Keep_ver2.4.2.33.zip']], 'версию и прочее из файлов — запросили');
});

// Игра в списке архива (как после parseListing) и в папке на диске: 22 скрипта, System.json и index.html
function sameGameFixture(over = {}) {
  const zlib = require('zlib');
  const files = { 'data/System.json': '{"a":1}', 'index.html': '<html>', ...Object.fromEntries(Array.from({ length: 22 }, (_, i) => [`js/p${i}.js`, `plugin ${i}`])) };
  const content = (name) => over[name] ?? files[name];
  const listing = (prefix = 'Game/www/') => Object.keys(files).filter((n) => content(n) !== null).map((n) => ({ path: prefix + n, size: Buffer.byteLength(content(n)), encrypted: false, crc: zlib.crc32(Buffer.from(content(n))).toString(16).toUpperCase().padStart(8, '0') }));
  const write = async (dir) => { for (const n of Object.keys(files)) { await fsp.mkdir(path.dirname(path.join(dir, n)), { recursive: true }); await fsp.writeFile(path.join(dir, n), files[n]); } };
  return { files, listing, write };
}

test('такая игра уже есть: сверка списка архива с папкой игры — пути, размеры и CRC малых файлов', async (t) => {
  const { matchFolder, findSame } = require('../src/utils/sameGame.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'same-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'Lib');
  await sameGameFixture().write(dir);
  const fx = sameGameFixture();
  assert.strictEqual(await matchFolder(fx.listing(), dir), true, 'корень Game/www/');
  assert.strictEqual(await matchFolder(fx.listing(''), dir), true, 'корень без www');
  assert.strictEqual(await matchFolder(fx.listing('Pack/Game/'), dir), true, 'корень на два уровня глубже');
  assert.strictEqual(await matchFolder(fx.listing().map((e) => ({ ...e, path: e.path.replace(/\//g, '\\') })), dir), true, 'пути с обратной чертой (zip из Windows)');
  assert.strictEqual(await matchFolder([...fx.listing(), { path: 'Game/www', size: 0, encrypted: false, dir: true }], dir), true, 'папки в списке не мешают');
  // Новая версия: тот же набор файлов и размеры, другое содержимое скрипта — не копия
  assert.strictEqual(await matchFolder(sameGameFixture({ 'js/p3.js': 'plugin X' }).listing(), dir), false);
  // CRC нет (часть rar5, zip с AES) — не доказано, значит не копия
  assert.strictEqual(await matchFolder(fx.listing().map(({ crc, ...e }) => e), dir), false);
  // Не больше 1% лишних файлов — та же игра; больше — нет. Меньше 20 файлов — мало, чтобы ручаться
  const big = sameGameFixture();
  const bigDir = path.join(root, 'Big');
  await big.write(bigDir);
  for (let i = 0; i < 200; i++) await fsp.writeFile(path.join(bigDir, `img${i}.png`), `i${i}`);
  const bigList = [...big.listing(), ...Array.from({ length: 200 }, (_, i) => ({ path: `Game/www/img${i}.png`, size: `i${i}`.length, encrypted: false, crc: '00000001' }))];
  await fsp.writeFile(path.join(bigDir, 'extra.txt'), 'x');
  assert.strictEqual(await matchFolder(bigList, bigDir), false, 'CRC картинки из списка не совпал с диском');
  const zlib = require('zlib');
  const fixed = bigList.map((e) => (/img/.test(e.path) ? { ...e, crc: zlib.crc32(Buffer.from(`i${e.path.match(/\d+/)[0]}`)).toString(16).padStart(8, '0') } : e));
  assert.strictEqual(await matchFolder(fixed, bigDir), true, 'один лишний файл из 224 — в пределах 1%');
  // Хотфикс: два файла с другим размером — это меньше 1% файлов, но другая версия, а не копия (допуск — только на лишние файлы)
  const patched = fixed.map((e) => (/img(3|4)\.png$/.test(e.path) ? { ...e, size: e.size + 5 } : e));
  assert.strictEqual(await matchFolder(patched, bigDir), false, 'другой размер у двух файлов из 224 — новая версия');
  // Сейв и кэш проводника — не содержимое игры: размер у них свой в каждой папке
  await fsp.mkdir(path.join(bigDir, 'save'), { recursive: true });
  await fsp.writeFile(path.join(bigDir, 'save', 'file1.rpgsave'), 'abc');
  const withOwn = [...fixed, { path: 'Game/www/save/file1.rpgsave', size: 40, encrypted: false, crc: '00000002' }];
  assert.strictEqual(await matchFolder(withOwn, bigDir), true, 'сейв с другим размером копию не отменяет');
  for (let i = 0; i < 5; i++) await fsp.writeFile(path.join(bigDir, `more${i}.txt`), 'x');
  assert.strictEqual(await matchFolder(fixed, bigDir), false, 'лишних больше 1%');
  assert.strictEqual(await matchFolder(fx.listing().slice(0, 10), dir), false, 'мало файлов');
  assert.strictEqual(await matchFolder(fx.listing().filter((e) => !/System/.test(e.path)), dir), false, 'нет data/System.json — не игра MV/MZ');
  assert.strictEqual(await matchFolder(fx.listing(), path.join(root, 'Nope')), false, 'папки нет');
  // Выбор среди игр: по размеру отсеивается, нет подходящей — null
  assert.strictEqual(await findSame(fx.listing(), [{ id: 'Big', size: 0 }, { id: 'Lib', size: 0 }], root), 'Lib');
  assert.strictEqual(await findSame(fx.listing(), [{ id: 'Lib', size: 1e9 }], root), null, 'размер игры сильно другой');
  assert.strictEqual(await findSame([], [{ id: 'Lib', size: 0 }], root), null);
});

test('загрузка: такая игра уже в библиотеке — не распаковываем и второй копии нет; обновление, патч и человек — как раньше; из «Входящих» — в корзину', async (t) => {
  const crypto = require('crypto');
  const rig = await uploadRig(t);
  const fx = sameGameFixture();
  await fx.write(path.join(rig.gamesDir, 'Lib'));
  rig.entries = fx.listing();
  let n = 0;
  const upload = async (name, extra = {}) => {
    const file = crypto.randomBytes(512);
    const { id } = (await rig.start({ name, size: file.length, fingerprint: `s${++n}`, ...extra })).body;
    await rig.chunk(id, 0, file);
    await rig.svc.jobs.get(id);
    return { id, ...(await rig.status(id)) };
  };
  const folders = async () => (await fsp.readdir(rig.gamesDir)).filter((n) => !n.startsWith('_')).sort();
  const finished = [];
  rig.svc.onFinished = (info) => { finished.push(info); };
  rig.svc.unattendedMs = 0;

  const same = await upload('Lib.zip');
  assert.deepStrictEqual([same.state, same.same, same.folder, same.copy], ['done', true, 'Lib', false]);
  assert.strictEqual(rig.archives.length, 0, 'не распаковывали');
  assert.strictEqual(rig.hashed.length, 0, 'и MD5 архива не считали');
  assert.deepStrictEqual([await folders(), rig.added], [['Lib'], []], 'ни Lib_1, ни новой игры');
  assert.deepStrictEqual(await fsp.readdir(rig.dir), [`${same.id}.json`], 'архив убран');
  assert.deepStrictEqual(rig.kept, [], 'загруженный страницей — не в корзину');
  await rig.until(async () => finished.length === 1, 'сообщение о загрузке');
  assert.deepStrictEqual([finished[0].state, finished[0].same, finished[0].folder], ['done', true, 'Lib']);

  // Другое содержимое (новая версия с теми же размерами) — обычная новая игра, распаковка как раньше
  rig.entries = sameGameFixture({ 'js/p3.js': 'plugin X' }).listing();
  const fresh = await upload('Lib2.zip');
  assert.deepStrictEqual([fresh.state, !!fresh.same, fresh.folder], ['done', false, 'Lib2']);
  assert.strictEqual(rig.archives.length, 1);

  // Человек с правом загрузки — сверки нет: ответ «уже в библиотеке» раскрыл бы ему закрытую игру
  rig.entries = fx.listing();
  rig.person = { id: 'uaaa', isOwner: false };
  const by = await upload('Mine.zip');
  rig.person = undefined;
  assert.deepStrictEqual([by.state, !!by.same, rig.archives.length], ['done', false, 2]);

  // Обновление игры и патч — осознанные: идут как раньше, хоть содержимое то же
  const upd = await upload('Lib_v2.zip', { target: 'Lib' });
  assert.deepStrictEqual([upd.state, !!upd.same, upd.target, rig.refreshed.length], ['done', false, 'Lib', 1]);
  assert.strictEqual(rig.archives.length, 3, 'архив обновления распакован');
  await fsp.mkdir(path.join(rig.gamesDir, 'G'), { recursive: true });
  await sameGameFixture().write(path.join(rig.gamesDir, 'G'));
  rig.entries = fx.listing();
  const patch = await upload('Patch.zip', { target: 'G', mode: 'patch' });
  assert.deepStrictEqual([!!patch.same, rig.archives.length], [false, 4], 'архив патча распакован');

  // Обновление и патч переписали свои папки — для «Входящих» возвращаем Lib как была, остальные убираем
  await fsp.rm(path.join(rig.gamesDir, 'G'), { recursive: true });
  await fsp.rm(path.join(rig.gamesDir, 'Lib'), { recursive: true });
  await fsp.rm(path.join(rig.gamesDir, 'Lib2'), { recursive: true });
  await fx.write(path.join(rig.gamesDir, 'Lib'));
  // Из «Входящих»: дубликат — в корзину, а не стёрт и не в _failed; загрузка закрывается на существующей игре
  const inboxDir = path.join(path.dirname(rig.dir), '_inbox');
  await fsp.mkdir(inboxDir, { recursive: true });
  const archive = path.join(inboxDir, 'Lib_again.zip');
  await fsp.writeFile(archive, 'dup bytes');
  const before = rig.archives.length;
  const id = await rig.svc.importFile(archive);
  await rig.until(async () => (await rig.svc.status(id)).state === 'done', 'дубликат принят');
  const st = await rig.svc.status(id);
  assert.deepStrictEqual([st.same, st.folder, rig.archives.length], [true, 'Lib', before]);
  assert.deepStrictEqual(rig.kept, ['same-Lib_again.zip']);
  assert.strictEqual(await fsp.readFile(path.join(path.dirname(rig.dir), '_trash', 'same-Lib_again.zip'), 'utf8'), 'dup bytes', 'в корзине целый');
  assert.strictEqual(fs.existsSync(archive), false, 'во «Входящих» его нет');
  assert.strictEqual(fs.existsSync(path.join(inboxDir, '_failed')), false, 'и в _failed не попал');
});

test('загрузка: игра с полки — архив встаёт на её место без _old; патч к ней — нельзя; без полки папки нет — 404', async (t) => {
  const crypto = require('crypto');
  const rig = await uploadRig(t);
  rig.svc.isShelved = async (id) => id === 'Moon_v1';
  const refused = async (target, mode) => (await rig.start({ name: 'x.zip', size: 10, fingerprint: 'a', target, mode })).status;
  assert.deepStrictEqual([await refused('Moon_v1', 'patch'), await refused('Nope')], [403, 404]);

  // Тот же архив загрузили как новую игру — имя игры с полки занято: это другая игра, пока не скажут «это она»
  const same = crypto.randomBytes(2048);
  const { id: id0 } = (await rig.start({ name: 'Moon_v1.zip', size: same.length, fingerprint: 's0' })).body;
  await rig.chunk(id0, 0, same);
  await rig.svc.jobs.get(id0);
  assert.deepStrictEqual([(await rig.status(id0)).folder, rig.added], ['Moon_v1_1', ['Moon_v1_1']]);
  // Имя занято — это вторая карточка: страница скажет об этом, а не просто «игра добавлена»
  assert.strictEqual((await rig.status(id0)).copy, true);
  const fresh = crypto.randomBytes(2048);
  const { id: free } = (await rig.start({ name: 'Free_game.zip', size: fresh.length, fingerprint: 's9' })).body;
  await rig.chunk(free, 0, fresh);
  await rig.svc.jobs.get(free);
  assert.deepStrictEqual([(await rig.status(free)).folder, (await rig.status(free)).copy], ['Free_game', false]);
  rig.added.length = 1;

  const file = crypto.randomBytes(4096);
  const { id } = (await rig.start({ name: 'Moon_v1.2.zip', size: file.length, fingerprint: 's1', target: 'Moon_v1' })).body;
  await rig.chunk(id, 0, file);
  await rig.svc.jobs.get(id);
  const st = await rig.status(id);
  assert.deepStrictEqual([st.state, st.folder, st.error], ['done', 'Moon_v1', '']);
  assert.strictEqual(await fsp.readFile(path.join(rig.gamesDir, 'Moon_v1', 'index.html'), 'utf8'), 'game', 'файлы — в папке игры с полки');
  assert.ok(!require('fs').existsSync(path.join(rig.gamesDir, '_old')), 'прежних файлов не было — и в _old ничего');
  assert.deepStrictEqual(rig.added, ['Moon_v1_1'], 'новой игры от загрузки на полку не появилось (Moon_v1_1 — загруженная выше как новая)');
  assert.deepStrictEqual(rig.refreshed, [['Moon_v1', 'Moon_v1.2.zip']], 'версию и прочее из файлов — запросили (это и снимает полку)');

  // Прежние файлы ещё в корзине (services/trash.js, shelfToOld) — встают прежней версией в _old, как при обычном обновлении
  rig.svc.isShelved = async (id) => id === 'Sun_v1';
  rig.svc.oldFromShelf = async (game, to) => {
    await fsp.mkdir(to, { recursive: true });
    await fsp.writeFile(path.join(to, 'index.html'), 'old');
    return game === 'Sun_v1';
  };
  const file2 = crypto.randomBytes(4096);
  const { id: id2 } = (await rig.start({ name: 'Sun_v1.1.zip', size: file2.length, fingerprint: 's2', target: 'Sun_v1' })).body;
  await rig.chunk(id2, 0, file2);
  await rig.svc.jobs.get(id2);
  assert.strictEqual((await rig.status(id2)).state, 'done');
  const stamps = await fsp.readdir(path.join(rig.gamesDir, '_old', 'Sun_v1'));
  assert.strictEqual(stamps.length, 1);
  assert.strictEqual(await fsp.readFile(path.join(rig.gamesDir, '_old', 'Sun_v1', stamps[0], 'index.html'), 'utf8'), 'old', 'прежняя версия — из корзины');
  assert.strictEqual(await fsp.readFile(path.join(rig.gamesDir, 'Sun_v1', 'index.html'), 'utf8'), 'game', 'новая — на месте');
});

test('загрузка: сервер перезапустился посреди замены папок — доделываем по тому, где что лежит', async (t) => {
  const crypto = require('crypto');
  const { UploadService } = require('../src/services/uploads.js');
  const rig = await uploadRig(t);
  const file = crypto.randomBytes(4096);
  await fsp.mkdir(rig.dir, { recursive: true });
  const put = async (target, stamp) => {
    const id = UploadService.idFor('New.zip', file.length, 'u2', target);
    await fsp.mkdir(path.join(rig.gamesDir, '_old', target, stamp), { recursive: true });
    await fsp.writeFile(path.join(rig.gamesDir, '_old', target, stamp, 'index.html'), 'old');
    await fsp.writeFile(path.join(rig.dir, `${id}.archive`), file);
    await fsp.writeFile(path.join(rig.dir, `${id}.json`), JSON.stringify({ id, name: 'New.zip', size: file.length, state: 'processing', target, backup: path.join(target, stamp) }));
    return id;
  };
  // G: прежняя версия уже в _old, а новой в папке игры ещё нет
  const g = await put('G', '2026-09-28-10-00-00');
  // H: новая уже на месте, а записать это не успели — второй раз не меняем
  const h = await put('H', '2026-09-28-10-00-01');
  await fsp.mkdir(path.join(rig.gamesDir, 'H'));
  await fsp.writeFile(path.join(rig.gamesDir, 'H', 'index.html'), 'already new');
  rig.restart();
  await rig.svc.recover();
  await Promise.all([...rig.svc.jobs.values()]);
  assert.deepStrictEqual([(await rig.status(g)).state, (await rig.status(h)).state], ['done', 'done']);
  assert.strictEqual(await fsp.readFile(path.join(rig.gamesDir, 'G', 'index.html'), 'utf8'), 'game');
  assert.strictEqual(await fsp.readFile(path.join(rig.gamesDir, 'H', 'index.html'), 'utf8'), 'already new');
  assert.strictEqual(await fsp.readFile(path.join(rig.gamesDir, '_old', 'G', '2026-09-28-10-00-00', 'index.html'), 'utf8'), 'old');
  assert.deepStrictEqual(rig.added, []);
});

test('загрузка: имя папки — буквы любого алфавита, не длиннее 200 байт, без букв — game_…', async (t) => {
  const crypto = require('crypto');
  const rig = await uploadRig(t);
  const file = crypto.randomBytes(1024);
  const folderOf = async (name) => {
    const { id } = (await rig.start({ name, size: file.length, fingerprint: crypto.randomBytes(4).toString('hex') })).body;
    await rig.chunk(id, 0, file);
    await rig.svc.jobs.get(id);
    return (await rig.status(id)).folder;
  };
  assert.strictEqual(await folderOf('花の丘.zip'), '花の丘');
  assert.strictEqual(await folderOf('Ведьма: v1.2.7z'), 'Ведьма_ v1.2');
  const long = await folderOf(`${'呪い'.repeat(60)}.rar`);
  assert.ok(Buffer.byteLength(long) <= 200 && long.startsWith('呪い呪い'), `${Buffer.byteLength(long)} байт`);
  assert.match(await folderOf('!!!.zip'), /^game_\d+$/);
});

test('новая версия в базе: название и своя версия — из новой версии (название, вписанное руками, не трогаем); пропавшая обложка — заново; остальное как было', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT, cover TEXT, my_version TEXT, text_lang TEXT, playtime INTEGER, description TEXT, meta_locked TEXT DEFAULT '[]',
    shelved_at INTEGER DEFAULT 0,
    engine TEXT DEFAULT '', engine_version TEXT DEFAULT '', rtp TEXT DEFAULT '')`);
  const add = (...values) => db.run('INSERT INTO games (id, title, cover, my_version, text_lang, playtime, description) VALUES (?, ?, ?, ?, ?, ?, ?)', values);
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'refresh-'));
  const prev = { db: dbService.db, dir: dbService.GAMES_DIR };
  dbService.db = db;
  dbService.GAMES_DIR = root;
  const { redisClient } = require('../src/utils/cache.js');
  t.mock.method(redisClient, 'del', async () => 1);
  t.mock.method(dbService, 'fillTextLang', async () => {});
  t.after(async () => {
    dbService.db = prev.db;
    dbService.GAMES_DIR = prev.dir;
    await db.close();
    await fsp.rm(root, { recursive: true, force: true });
  });

  // A: версия в имени архива; обложкой был титульный экран, которого в новой версии нет
  await fsp.mkdir(path.join(root, 'A', 'img', 'titles1'), { recursive: true });
  // Настоящий PNG 1280×720: запасной выбор обложки отбрасывает файлы без размера (utils/titleCover.js)
  const titlePng = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from([0, 0, 5, 0, 0, 0, 2, 0xd0]), Buffer.alloc(20)]);
  await fsp.writeFile(path.join(root, 'A', 'img', 'titles1', 'New.png'), titlePng);
  await add('A', 'Game A', 'A/img/titles1/Old.png', '1.3', '{"main":"en"}', 500, 'desc');
  // Игра была «на полке» (services/trash.js): файлы новой версии легли на место — она снова игра
  await db.run('UPDATE games SET shelved_at = 1767225600000 WHERE id = ?', ['A']);
  assert.deepStrictEqual(await dbService.refreshGame('A', path.join(root, 'A'), { archiveName: 'Game_A_v2.03.zip' }), { version: '2.03' });
  const a = await db.get('SELECT * FROM games WHERE id = ?', 'A');
  assert.deepStrictEqual(a,
    { id: 'A', title: 'Game A', cover: 'A/img/titles1/New.png', my_version: '2.03', text_lang: null, playtime: 500, description: 'desc', meta_locked: '[]', shelved_at: 0,
      engine: '', engine_version: '', rtp: '' },
    'названия в новой версии нет — прежнее остаётся; подсказка «Похоже, это …» была про прежнюю — уходит');

  // B: в имени архива версии нет — берём из названия в System.json; обложка из _media остаётся
  await fsp.mkdir(path.join(root, 'B', 'data'), { recursive: true });
  await fsp.writeFile(path.join(root, 'B', 'data', 'System.json'), JSON.stringify({ gameTitle: 'Game B Ver1.10' }));
  await add('B', 'Game B Ver1.0', '_media/B/cover-1.jpg', '', null, 0, '');
  await dbService.refreshGame('B', path.join(root, 'B'), { archiveName: 'GameB.zip' });
  assert.deepStrictEqual(await db.get('SELECT title, cover, my_version FROM games WHERE id = ?', 'B'), { title: 'Game B Ver1.10', cover: '_media/B/cover-1.jpg', my_version: '1.10' });
  // Архив скачан «Загрузить» из темы, в имени версии нет — версия темы главнее названия в System.json (его забывают обновить)
  await dbService.refreshGame('B', path.join(root, 'B'), { archiveName: 'GameB.zip', version: '1.2' });
  assert.strictEqual((await db.get('SELECT my_version FROM games WHERE id = ?', 'B')).my_version, '1.2');

  // D: название вписано руками — новая версия его не меняет
  await fsp.mkdir(path.join(root, 'D', 'data'), { recursive: true });
  await fsp.writeFile(path.join(root, 'D', 'data', 'System.json'), JSON.stringify({ gameTitle: 'Game D v2' }));
  await add('D', 'Моё название', '', '', null, 0, '');
  await db.run(`UPDATE games SET meta_locked = '["title"]' WHERE id = 'D'`);
  await dbService.refreshGame('D', path.join(root, 'D'), { archiveName: 'GameD_v2.zip' });
  assert.strictEqual((await db.get('SELECT title FROM games WHERE id = ?', 'D')).title, 'Моё название');

  // C: версии нигде нет — своя версия прежняя
  await fsp.mkdir(path.join(root, 'C'));
  await add('C', 'Game C', 'C/icon/icon.png', '1.0', null, 0, '');
  const backup = path.join(root, '_old', 'C', '2026-09-28-10-00-00');
  await fsp.mkdir(backup, { recursive: true });
  await dbService.refreshGame('C', path.join(root, 'C'), { archiveName: 'GameC.zip', backupDir: backup });
  assert.deepStrictEqual(await db.get('SELECT my_version, cover FROM games WHERE id = ?', 'C'), { my_version: '1.0', cover: null });

  // Рядом с прежней версией — какими были своя версия и обложка; повторный заход их не перезаписывает
  const saved = JSON.parse(await fsp.readFile(`${backup}.json`, 'utf8'));
  assert.deepStrictEqual(saved, { title: 'Game C', my_version: '1.0', cover: 'C/icon/icon.png' });
  await dbService.refreshGame('C', path.join(root, 'C'), { archiveName: 'GameC_v9.zip', backupDir: backup });
  assert.deepStrictEqual(JSON.parse(await fsp.readFile(`${backup}.json`, 'utf8')), saved);
  // «Вернуть прежнюю версию» возвращает и их — название тоже
  await db.run(`UPDATE games SET title = 'Game C 2.0' WHERE id = 'C'`);
  await db.run(`UPDATE games SET my_version = '2.0', cover = 'C/cover.png' WHERE id = 'C'`);
  const aside = path.join(root, '_old', 'C', '2026-09-28-11-00-00');
  await dbService.restoreGame('C', saved, { backupDir: aside });
  assert.deepStrictEqual(await db.get('SELECT title, my_version, cover, text_lang FROM games WHERE id = ?', 'C'), { title: 'Game C', my_version: '1.0', cover: 'C/icon/icon.png', text_lang: null });
  // Второй «Вернуть» — обратно к новой: её название, версия и обложка легли рядом с ней при первом возврате
  const newer = JSON.parse(await fsp.readFile(`${aside}.json`, 'utf8'));
  assert.deepStrictEqual(newer, { title: 'Game C 2.0', my_version: '2.0', cover: 'C/cover.png' });
  await dbService.restoreGame('C', newer, { backupDir: backup });
  assert.deepStrictEqual(await db.get('SELECT title, my_version, cover FROM games WHERE id = ?', 'C'), { title: 'Game C 2.0', my_version: '2.0', cover: 'C/cover.png' });
});

test('загрузка: отмена обрывает идущий кусок и убирает архив; во время распаковки отменить нельзя', async (t) => {
  const crypto = require('crypto');
  const rig = await uploadRig(t);
  const file = crypto.randomBytes(512 * 1024);
  const { id } = (await rig.start({ name: 'C.zip', size: file.length, fingerprint: 'f6' })).body;
  rig.hang(id, 0, file, 64 * 1024);
  await rig.until(async () => (await rig.size(id)) === 64 * 1024, '64 КБ на диске');
  assert.deepStrictEqual((await rig.call('POST', `/cancel?id=${id}`)).body, { cancelled: true });
  assert.strictEqual(rig.svc.writing.size, 0);
  assert.deepStrictEqual(await fsp.readdir(rig.dir), [], 'недогруженное убрано сразу');
  assert.strictEqual((await rig.call('GET', `/status?id=${id}`)).status, 404);

  let unblock;
  rig.extract = () => new Promise((resolve) => { unblock = resolve; });
  const { id: id2 } = (await rig.start({ name: 'D.zip', size: file.length, fingerprint: 'f6' })).body;
  await rig.chunk(id2, 0, file);
  await rig.until(() => unblock, 'распаковка началась');
  assert.strictEqual((await rig.status(id2)).step, 'extract', 'что делает распаковка — видно в состоянии');
  const refused = await rig.call('POST', `/cancel?id=${id2}`);
  assert.deepStrictEqual([refused.status, refused.body.state], [409, 'processing']);
  unblock();
  await rig.svc.jobs.get(id2);
  assert.match((await rig.status(id2)).error, /нет игры/, 'распаковка шла своим чередом');
});

test('загрузка: непонятные запросы — отказ, на диск ничего', async (t) => {
  const rig = await uploadRig(t);
  const statuses = [];
  for (const json of [
    { name: 'game.exe', size: 10, fingerprint: 'a' },
    { name: '../x.zip', size: 10, fingerprint: 'a' },
    { name: 'x.zip', size: -1, fingerprint: 'a' },
    { name: 'x.zip', size: 1.5, fingerprint: 'a' },
    { name: 'x.zip', size: 10, fingerprint: '' },
    { name: 'x.zip', size: 10, fingerprint: 'A/B' },
  ]) statuses.push((await rig.start(json)).status);
  assert.deepStrictEqual(statuses, [400, 400, 400, 400, 400, 400]);
  assert.strictEqual((await rig.chunk('../../etc', 0, Buffer.from('x'))).status, 400);
  assert.strictEqual((await rig.chunk('0'.repeat(32), 0, Buffer.from('x'))).status, 404);
  const { id } = (await rig.start({ name: 'x.zip', size: 10, fingerprint: 'a' })).body;
  assert.strictEqual((await rig.call('POST', `/chunk?id=${id}`, { body: Buffer.from('x') })).status, 400, 'без места в файле');
  assert.strictEqual((await rig.call('POST', `/chunk?id=${id}&offset=-5`, { body: Buffer.from('x') })).status, 400);
  assert.strictEqual((await rig.call('GET', '/status?id=nope')).status, 400);
  assert.strictEqual(await rig.size(id), 0);
});

test('загрузка: журнал страницы — одной строкой в журнал сервера, без переводов строк', async (t) => {
  const rig = await uploadRig(t);
  const logged = [];
  t.mock.method(console, 'log', (...args) => { logged.push(args.join(' ')); });
  const beacon = JSON.stringify({ name: 'G.zip', why: 'кусок молчит', ua: 'iPhone OS 26', standalone: true, lines: ['0.1 начало', '0.4 → кусок 0.0–16.0 МБ (xhr)\nлишнее'] });
  const r = await rig.call('POST', '/trace', { body: Buffer.from(beacon), type: 'text/plain;charset=UTF-8' });
  t.mock.restoreAll();
  assert.strictEqual(r.status, 204);
  // Строка «[Redis] Подключён» из cache.js попадает в перехват, если модуль загружен впервые именно здесь
  assert.deepStrictEqual(logged.filter((l) => l.startsWith('[Upload]')), ['[Upload] журнал «G.zip» (кусок молчит) с 127.0.0.1, iPhone OS 26, веб-приложение: 0.1 начало | 0.4 → кусок 0.0–16.0 МБ (xhr) лишнее']);
});

test('7-Zip: разбор списка и понятные причины отказа', () => {
  const { parseListing, explain7z } = require('../src/services/uploads.js');
  const listing = 'Path = g\nFolder = +\nSize = 0\nAttributes = D drwxr-xr-x\nEncrypted = -\n\n'
    + 'Path = g/www/index.html\nFolder = -\nSize = 3\nAttributes =  -rw-r--r--\nEncrypted = +\n';
  assert.deepStrictEqual(parseListing(listing), [
    { path: 'g', size: 0, encrypted: false, dir: true },
    { path: 'g/www/index.html', size: 3, encrypted: true },
  ]);
  // CRC и признак папки — как их отдаёт 7zz: у zip «Folder = +», у 7z только «Attributes = D …», у файла без CRC поля нет
  assert.deepStrictEqual(parseListing('Path = a\nSize = 0\nAttributes = D drwxr-xr-x\nCRC = \nEncrypted = -\n\nPath = a/b.js\nSize = 3\nAttributes = A -rw-r--r--\nCRC = DDA1B006\nEncrypted = -\n'), [
    { path: 'a', size: 0, encrypted: false, dir: true },
    { path: 'a/b.js', size: 3, encrypted: false, crc: 'DDA1B006' },
  ]);
  assert.match(explain7z('ERROR: e.7z Cannot open encrypted archive. Wrong password?', 2).message, /под паролем/);
  assert.match(explain7z('Open ERROR: Cannot open the file as [zip] archive\nERRORS: Is not archive', 2).message, /не открывается как архив/);
  assert.match(explain7z('ERROR: CRC Failed : g/www/a.bin', 2).message, /повреждён/);
  assert.match(explain7z('ERROR: Dangerous link path was ignored : g/www/up : ../../tmp', 2).message, /ссылка/);
  assert.match(explain7z('ERROR: something odd', 7).message, /7-Zip не справился: ERROR: something odd/);
});

test('загрузка: отказ кодом — движок, нет игры, повреждён; код доходит до состояния и списка, текст журнала прежний', async (t) => {
  const crypto = require('crypto');
  const { explain7z } = require('../src/services/uploads.js');
  // Ядра RGSS нет (как в CI): params.rgss — false, текст — прежний «только MV и MZ»
  await fakeRgssCore(t, { none: true });
  const rig = await uploadRig(t);
  const file = crypto.randomBytes(2048);
  let n = 0;
  const upload = async () => {
    const { id } = (await rig.start({ name: `C${++n}.rar`, size: file.length, fingerprint: 'f6' })).body;
    await rig.chunk(id, 0, file);
    await rig.svc.jobs.get(id);
    return rig.status(id);
  };
  const put = (rel) => async (out) => {
    await fsp.mkdir(path.dirname(path.join(out, rel)), { recursive: true });
    await fsp.writeFile(path.join(out, rel), 'x');
  };
  rig.extract = put('Game/archive.rpa');
  const renpy = await upload();
  assert.deepStrictEqual([renpy.state, renpy.reason, renpy.params], ['error', 'other-engine', { engine: ["Ren'Py"], rgss: false }]);
  assert.match(renpy.error, /^Это игра на Ren'Py — библиотека запускает только игры на RPG Maker MV и MZ$/);
  rig.extract = put('Game/Wolf.wolf');
  const wolf = await upload();
  assert.deepStrictEqual(wolf.params, { engine: ['WOLF RPG Editor'], rgss: false });
  // Файлы RPG Maker VX Ace без Game.ini — перевод или патч, а не игра: свой отказ без списка движков
  rig.extract = put('Game/Game.rgss3a');
  const vx = await upload();
  assert.deepStrictEqual([vx.reason, vx.params], ['rgss-incomplete', undefined]);
  assert.match(vx.error, /часть игры на RPG Maker VX Ace, VX или XP \(перевод или патч\)/);
  rig.extract = put('readme.txt');
  assert.strictEqual((await upload()).reason, 'no-game');
  let opened = 0;
  rig.extract = async (out) => put(opened++ === 0 ? 'inner.zip' : 'readme.txt')(out);
  assert.strictEqual((await upload()).reason, 'no-game-nested');
  const refused = async (text) => {
    rig.extract = async () => { throw explain7z(text, 2); };
    return upload();
  };
  assert.strictEqual((await refused('ERROR: CRC Failed : a.bin')).reason, 'archive-broken');
  assert.strictEqual((await refused('Open ERROR: Cannot open the file as [zip] archive')).reason, 'archive-bad');
  assert.strictEqual((await refused('ERROR: Missing volume : a.002')).reason, 'archive-volumes');
  const odd = await refused('ERROR: something odd');
  assert.deepStrictEqual([odd.reason, odd.params], ['archive-tool', { detail: 'ERROR: something odd' }]);
  rig.extract = null;
  rig.entries = [{ path: 'a/../../x', size: 1, encrypted: false }];
  assert.strictEqual((await upload()).reason, 'archive-path');
  rig.entries = null;
  const listed = (await rig.call('GET', '/list')).body.find((x) => x.id === renpy.id);
  assert.deepStrictEqual([listed.reason, listed.params], ['other-engine', { engine: ["Ren'Py"], rgss: false }], 'строка «не догружено» — с тем же кодом');
  await rig.svc.writeMeta({ ...(await rig.svc.readMeta(renpy.id)), inbox: true, createdAt: 5 });
  const inbox = await rig.svc.inboxStatus([renpy.name], 0);
  assert.deepStrictEqual([inbox.reason, inbox.params], ['other-engine', { engine: ["Ren'Py"], rgss: false }], 'и ход «Загрузить» — тоже');

  // Под паролем — не ошибка, а ожидание: кода нет, страница смотрит на state
  rig.entries = [{ path: 'Game/www/index.html', size: 10, encrypted: true }];
  const locked = await upload();
  assert.deepStrictEqual([locked.state, locked.reason], ['password', '']);
  const empty = await rig.call('POST', `/password?id=${locked.id}`, { json: { password: '' } });
  assert.deepStrictEqual([empty.status, empty.body.reason], [400, 'password-empty']);
  rig.entries = null;

  // Отказы по HTTP: не архив, загрузки уже нет, нет места — тоже кодом
  const notArchive = await rig.start({ name: 'notes.txt', size: 5, fingerprint: 'f6' });
  assert.deepStrictEqual([notArchive.status, notArchive.body.reason], [400, 'archive-only']);
  const gone = await rig.call('GET', `/status?id=${'0'.repeat(32)}`);
  assert.deepStrictEqual([gone.status, gone.body.reason], [404, 'upload-gone']);
  rig.free = 1024 ** 3;
  const full = await rig.start({ name: 'Big.zip', size: file.length, fingerprint: 'f7' });
  assert.deepStrictEqual([full.status, full.body.reason], [507, 'space']);
});

test('telegram: причина неудачной загрузки — на языке получателя, незнакомый код — без русского текста', async (t) => {
  const { tg, sent } = await telegramRig(t);
  const error = "Это игра на Ren'Py — библиотека запускает только игры на RPG Maker MV и MZ";
  const failed = (extra) => tg.uploadFinished({ name: 'g.zip', state: 'error', error, unattended: true, ...extra });
  await failed({ reason: 'other-engine', params: { engine: ["Ren'Py"] } });
  assert.ok(sent().at(-1).body.text.includes(error), 'по-русски — слова самого сервера');
  await tg.savePrefs({ lang: 'en' });
  await failed({ reason: 'other-engine', params: { engine: ['RPG Maker 2000', '2003'] } });
  assert.match(sent().at(-1).body.text, /made with RPG Maker 2000 or 2003; Mimikin only runs RPG Maker MV and MZ games/);
  // Ядро RGSS установлено — и список того, что запускаем, длиннее
  await failed({ reason: 'other-engine', params: { engine: ['Unity'], rgss: true } });
  assert.match(sent().at(-1).body.text, /made with Unity; Mimikin runs RPG Maker MV, MZ, VX Ace, VX and XP games/);
  await failed({ reason: 'rgss-core' });
  assert.match(sent().at(-1).body.text, /VX Ace, VX and XP games do not run here yet: their engine is not installed/);
  await failed({ reason: 'rgss-incomplete' });
  assert.match(sent().at(-1).body.text, /part of an RPG Maker VX Ace, VX or XP game \(a translation or patch\)/);
  await tg.savePrefs({ lang: 'de' });
  await failed({ reason: 'no-game' });
  assert.match(sent().at(-1).body.text, /kein Spiel/);
  await failed({ reason: 'other-engine', params: { engine: ['Unity'], rgss: true } });
  assert.match(sent().at(-1).body.text, /Mimikin startet Spiele aus RPG Maker MV, MZ, VX Ace, VX und XP/);
  await failed({ reason: 'rgss-core' });
  assert.match(sent().at(-1).body.text, /die Engine dafür ist nicht installiert/);
  await failed({ reason: 'rgss-incomplete' });
  assert.match(sent().at(-1).body.text, /nur ein Teil eines Spiels aus RPG Maker VX Ace, VX oder XP/);
  await failed({ reason: '' });
  assert.match(sent().at(-1).body.text, /Serverprotokoll/);
  for (const m of sent().slice(1)) assert.ok(!/[а-яё]/i.test(m.body.text.replace(/\n.*/s, '')), m.body.text);
});

// --- Патчи и моды поверх игры (services/uploads.js) ---
test('патч: место для файлов — по совпадениям с игрой, без учёта регистра; программа-патчер — понятный отказ', () => {
  const { planPatch } = require('../src/services/uploads.js');
  const game = ['www/index.html', 'www/data/Map001.json', 'www/data/System.json', 'www/img/pictures/Title.png', 'www/js/plugins.js', 'Game.exe'];
  const r = planPatch(['English Patch/www/data/map001.json', 'English Patch/www/js/plugins/Walk.js', 'English Patch/Readme.txt'], game);
  assert.deepStrictEqual(r.plan, [
    { from: 'English Patch/www/data/map001.json', to: 'www/data/Map001.json', replace: true },
    { from: 'English Patch/www/js/plugins/Walk.js', to: 'www/js/plugins/Walk.js', replace: false },
  ]);
  assert.deepStrictEqual([r.replaced, r.added, r.skipped], [1, 1, 1]);
  // Патч без www — к www игры
  assert.strictEqual(planPatch(['img/pictures/Title.png'], game).plan[0].to, 'www/img/pictures/Title.png');
  // Мод только добавляет файлы — туда, где папки движка
  assert.strictEqual(planPatch(['Mod/js/plugins/Cheat.js'], game).plan[0].to, 'www/js/plugins/Cheat.js');
  assert.throws(() => planPatch(['patcher/Patch.exe', 'patcher/diff.xdelta'], game), /программа-патчер/);
  assert.throws(() => planPatch(['something/else.bin'], game), /Не понял, куда класть/);
});

test('патч: ложится поверх копии игры, прежний вид — в _old, общие файлы не занимают места дважды', async (t) => {
  const rig = await uploadRig(t);
  const g = path.join(rig.gamesDir, 'G', 'www');
  await fsp.mkdir(path.join(g, 'data'), { recursive: true });
  await fsp.mkdir(path.join(g, 'img'), { recursive: true });
  await fsp.writeFile(path.join(g, 'index.html'), 'game');
  await fsp.writeFile(path.join(g, 'data', 'Map001.json'), 'jp');
  await fsp.writeFile(path.join(g, 'img', 'a.png'), 'picture');
  const opts = [];
  rig.svc.refreshGame = async (folder, dest, o) => { opts.push([folder, o.patch, o.archiveName]); return {}; };
  const finished = [];
  rig.svc.onFinished = (info) => { finished.push(info); };
  rig.svc.unattendedMs = 0;
  rig.entries = [{ path: 'Patch/www/data/Map001.json', size: 2, encrypted: false }];
  rig.extract = async (out) => {
    await fsp.mkdir(path.join(out, 'Patch', 'www', 'data'), { recursive: true });
    await fsp.mkdir(path.join(out, 'Patch', 'www', 'js', 'plugins'), { recursive: true });
    await fsp.writeFile(path.join(out, 'Patch', 'www', 'data', 'Map001.json'), 'en');
    await fsp.writeFile(path.join(out, 'Patch', 'www', 'js', 'plugins', 'Walk.js'), 'walk');
    await fsp.writeFile(path.join(out, 'Patch', 'README.txt'), 'read me');
  };
  const file = Buffer.from('patch-archive');
  // Без игры патч не начинается
  assert.strictEqual((await rig.start({ name: 'EnglishPatch.zip', size: file.length, fingerprint: 'p1', mode: 'patch' })).status, 400);
  const { body } = await rig.start({ name: 'EnglishPatch.zip', size: file.length, fingerprint: 'p1', target: 'G', mode: 'patch' });
  await rig.chunk(body.id, 0, file);
  await rig.until(async () => (await rig.status(body.id)).state === 'done', 'патч установлен');
  const st = await rig.status(body.id);
  assert.deepStrictEqual(st.patch, { replaced: 1, added: 1, skipped: 1 });
  assert.strictEqual(await fsp.readFile(path.join(g, 'data', 'Map001.json'), 'utf8'), 'en');
  assert.strictEqual(await fsp.readFile(path.join(g, 'js', 'plugins', 'Walk.js'), 'utf8'), 'walk');
  await assert.rejects(fsp.access(path.join(rig.gamesDir, 'G', 'README.txt')));
  const [stamp] = (await fsp.readdir(path.join(rig.gamesDir, '_old', 'G'))).filter((n) => !n.endsWith('.json'));
  const old = path.join(rig.gamesDir, '_old', 'G', stamp, 'www');
  assert.strictEqual(await fsp.readFile(path.join(old, 'data', 'Map001.json'), 'utf8'), 'jp');
  await assert.rejects(fsp.access(path.join(old, 'js')));
  // Неизменённый файл — один на обе версии
  assert.strictEqual((await fsp.stat(path.join(g, 'img', 'a.png'))).nlink, 2);
  assert.deepStrictEqual(opts, [['G', true, 'EnglishPatch.zip']]);
  await rig.until(async () => finished.length === 1, 'сообщение о загрузке');
  assert.deepStrictEqual([finished[0].state, finished[0].mode, finished[0].target, finished[0].unattended], ['done', 'patch', 'G', true]);
});

test('telegram: не больше 10 сообщений в час, проблемы — всегда и со звуком, одна и та же — раз в сутки', async (t) => {
  const { tg, sent } = await telegramRig(t);
  for (let i = 0; i < 12; i++) await tg.deliver('uploads', `G${i}`);
  assert.strictEqual(sent().length, 10);
  assert.strictEqual(await tg.problemOnce('disk', 'мало места'), true);
  assert.strictEqual(await tg.problemOnce('disk', 'мало места'), false);
  assert.strictEqual(sent().length, 11);
  assert.strictEqual(sent()[10].body.disable_notification, false);
});

test('telegram: копия больше предела уходит частями .part1…, меньше — одним файлом; слишком много частей — просьба скачать', async (t) => {
  const { partsOf } = require('../src/services/telegram.js');
  assert.deepStrictEqual(partsOf(9, 'b.zip', 4), [{ name: 'b.zip.part1', start: 0, end: 4 }, { name: 'b.zip.part2', start: 4, end: 8 }, { name: 'b.zip.part3', start: 8, end: 9 }]);
  assert.deepStrictEqual(partsOf(12, 'b.zip', 1).map((p) => p.name).slice(0, 2), ['b.zip.part01', 'b.zip.part02'], 'от 10 частей номера с нулём');
  const { tg, sent, calls } = await telegramRig(t);
  const root = tg.tmpDir;
  const make = (size) => { tg.buildBackup = async (dir) => { const file = path.join(dir, 'b.zip'); await fsp.writeFile(file, Buffer.alloc(size, 7)); return { file, name: 'b.zip', size, games: 2, saves: 1 }; }; };
  tg.limitBytes = 10;
  tg.partBytes = 4;
  make(9);
  assert.deepStrictEqual(await tg.checkBackup({ force: true }), { sent: true });
  assert.strictEqual(sent().length, 1, 'под предел — один файл как раньше');
  assert.match(sent()[0].body.document, /b\.zip>/);
  make(11);
  assert.deepStrictEqual(await tg.checkBackup({ force: true }), { sent: true });
  const parts = sent().slice(1);
  assert.deepStrictEqual(parts.map((c) => c.body.document), ['<file b.zip.part1>', '<file b.zip.part2>', '<file b.zip.part3>']);
  assert.match(parts[0].body.caption, /3 частями[\s\S]*cat b\.zip\.part\* &gt; b\.zip[\s\S]*copy \/b/);
  assert.strictEqual(parts[1].body.caption, 'Часть 2 из 3');
  // Больше MAX_PARTS кусков — не шлём, а просим скачать
  tg.partBytes = 1;
  make(25);
  const before = calls.length;
  assert.deepStrictEqual(await tg.checkBackup({ force: true }), { sent: false });
  assert.match(calls.slice(before).at(-1).body.text, /Скачайте её из меню/);
  assert.ok(root);
});

test('telegram: 502 на середине копии повторяет только упавший кусок, без дублей первых частей', async (t) => {
  const { tg, calls } = await telegramRig(t);
  tg.retryMs = 0;
  const { partsOf } = require('../src/services/telegram.js');
  const file = path.join(tg.tmpDir, 'p.zip');
  await fsp.writeFile(file, Buffer.alloc(9, 7));
  const real = tg.fetch;
  let failed = false;
  tg.fetch = async (url, init) => {
    if (init.body instanceof FormData && init.body.get('document').name === 'p.zip.part2' && !failed) {
      failed = true;
      return { status: 502, json: async () => ({ ok: false, description: 'Bad Gateway' }) };
    }
    return real(url, init);
  };
  const parts = partsOf(9, 'p.zip', 4);
  assert.strictEqual(await tg.deliver('service', 'копия', { document: { file, name: 'p.zip', parts, partText: (i, n) => `Часть ${i} из ${n}` } }), true);
  assert.ok(failed);
  const names = calls.filter((c) => c.method === 'sendDocument').map((c) => c.body.document);
  assert.deepStrictEqual(names, ['<file p.zip.part1>', '<file p.zip.part2>', '<file p.zip.part3>']);
});

test('telegram: загрузка — только если за ней никто не следил', async (t) => {
  const { tg, db, sent } = await telegramRig(t);
  await db.run("INSERT INTO games (id, title, link, meta_locked) VALUES ('G', 'Great Game', '', '[]')");
  await tg.uploadFinished({ name: 'g.zip', state: 'done', folder: 'G', unattended: false });
  assert.strictEqual(sent().length, 0);
  await tg.uploadFinished({ name: 'g.zip', state: 'done', folder: 'G', unattended: true });
  await tg.uploadFinished({ name: 'x.rar', state: 'password', unattended: true });
  assert.match(sent()[0].body.text, /Игра добавлена: <b>Great Game<\/b>/);
  assert.strictEqual(sent()[1].body.disable_notification, false);
  // Не хватило места на распаковку — архив ждёт, с числами
  await tg.uploadFinished({ name: 'big.7z', state: 'space', error: 'Не хватает места для распаковки', need: 3 * 1024 ** 3, free: 2 * 1024 ** 3, unattended: true });
  assert.match(sent()[2].body.text, /не хватило места на распаковку: нужно 3 ГБ, свободно 2 ГБ\. Архив сохранён/);
  // В ту же игру: новая версия — «обновлена», с полки — «вернулась»
  await tg.uploadFinished({ name: 'g2.zip', state: 'done', target: 'G', version: 'v2', unattended: true });
  await tg.uploadFinished({ name: 'g3.zip', state: 'done', target: 'G', version: 'v3', shelf: true, unattended: true });
  assert.match(sent()[3].body.text, /Игра обновлена: <b>Great Game<\/b> — версия v2/);
  assert.match(sent()[4].body.text, /Игра вернулась с полки: <b>Great Game<\/b> — версия v3/);
});

test('telegram: копия — раз в сутки и только если что-то изменилось; кнопка шлёт сразу', async (t) => {
  const { tg, db, sent } = await telegramRig(t);
  await db.run("INSERT INTO games (id, title, playtime) VALUES ('G', 'G', 10)");
  assert.deepStrictEqual(await tg.checkBackup(), { sent: true });
  assert.strictEqual(sent()[0].method, 'sendDocument');
  assert.strictEqual(sent()[0].body.document, '<file b.zip>');
  assert.deepStrictEqual(await tg.checkBackup(), { sent: false });
  await db.run("UPDATE games SET playtime = 20");
  // Изменилось, но суток не прошло
  assert.deepStrictEqual(await tg.checkBackup(), { sent: false });
  await tg.setJson('telegram_backup', { ...(await tg.getJson('telegram_backup')), at: Date.now() - 21 * 3600e3 });
  assert.deepStrictEqual(await tg.checkBackup(), { sent: true });
  assert.deepStrictEqual(await tg.checkBackup({ force: true }), { sent: true });
  assert.strictEqual(sent().length, 3);
});

test('telegram: отпечаток копии — с одним владельцем прежний до байта, а изменение у человека (строка или сейв) ведёт к новой копии', async (t) => {
  const crypto = require('crypto');
  const { tg, db, sent } = await telegramRig(t);
  await db.run("INSERT INTO games (id, title, playtime) VALUES ('G', 'G', 10)");
  const saves = path.join(tg.savesDir);
  await fsp.mkdir(path.join(saves, 'G'), { recursive: true });
  await fsp.writeFile(path.join(saves, 'G', 'RPG%20File1.json'), 'save');
  // Как считалось до людей: игры, список желаний, файлы сейвов владельца
  const old = async () => {
    const h = crypto.createHash('sha1');
    h.update(JSON.stringify(await db.all('SELECT id, title, status, rating, link, my_version, meta_locked, lastPlayed, playtime FROM games ORDER BY id')));
    h.update(JSON.stringify(await db.all('SELECT key FROM wishlist ORDER BY key')));
    const st = await fsp.stat(path.join(saves, 'G', 'RPG%20File1.json'));
    h.update(`G/RPG%20File1.json:${st.size}:${Math.round(st.mtimeMs)}\n`);
    return h.digest('hex');
  };
  assert.strictEqual(await tg.changeMark(), await old(), 'таблиц людей нет вовсе');
  await db.exec('CREATE TABLE user_games (user_id TEXT, game_id TEXT, playtime INTEGER, PRIMARY KEY (user_id, game_id)); CREATE TABLE user_wishlist (user_id TEXT, key TEXT, PRIMARY KEY (user_id, key))');
  assert.strictEqual(await tg.changeMark(), await old(), 'таблицы есть, но пусты — отпечаток тот же');

  assert.deepStrictEqual(await tg.checkBackup(), { sent: true });
  const aDay = async () => tg.setJson('telegram_backup', { ...(await tg.getJson('telegram_backup')), at: Date.now() - 21 * 3600e3 });
  await aDay();
  assert.deepStrictEqual(await tg.checkBackup(), { sent: false }, 'ничего не менялось');

  await db.run("INSERT INTO user_games VALUES ('u0123456789abcdef', 'G', 60)");
  await aDay();
  assert.deepStrictEqual(await tg.checkBackup(), { sent: true }, 'человек поиграл — копия нужна');
  await aDay();
  assert.deepStrictEqual(await tg.checkBackup(), { sent: false });

  const mine = path.join(saves, '.people', 'u0123456789abcdef', 'G');
  await fsp.mkdir(mine, { recursive: true });
  await fsp.writeFile(path.join(mine, 'RPG%20File1.json'), 'his save');
  await aDay();
  assert.deepStrictEqual(await tg.checkBackup(), { sent: true }, 'сейв человека — тоже');
  // История и моменты человека отпечаток не двигают, как и у владельца
  await fsp.mkdir(path.join(saves, '.people', 'u0123456789abcdef', '.history', 'G'), { recursive: true });
  await fsp.writeFile(path.join(saves, '.people', 'u0123456789abcdef', '.history', 'G', 'x.json'), 'old');
  await aDay();
  assert.deepStrictEqual(await tg.checkBackup(), { sent: false });
  assert.strictEqual(sent().length, 3);
});

test('telegram: привязка — по коду из ссылки, чужие сообщения не считаются', async (t) => {
  const { tg, calls, sent } = await telegramRig(t, { chat: null });
  const status = await tg.startLink({ lang: 'ru', library: 'http://192.168.1.40/' });
  assert.match(status.pending.url, /^https:\/\/t\.me\/my_rpg_bot\?start=\d{6}$/);
  const code = status.pending.code;
  let round = 0;
  tg.reply = (method) => {
    if (method !== 'getUpdates') return undefined;
    round++;
    if (round === 1) return [{ update_id: 1, message: { chat: { id: 7, type: 'private', first_name: 'Stranger' }, text: '/start 000000' } }];
    return [{ update_id: 2, message: { chat: { id: 9, type: 'private', first_name: 'Owner', username: 'own' }, text: `/start ${code}` } }];
  };
  await tg.poll();
  assert.deepStrictEqual(await tg.chat(), { id: 9, name: 'Owner (@own)' });
  // Второй опрос — уже после первого сообщения: оно подтверждено и больше не придёт
  assert.strictEqual(calls.filter((c) => c.method === 'getUpdates').at(-1).body.offset, 2);
  assert.match(sent()[0].body.text, /Библиотека подключена/);
  assert.strictEqual((await tg.status()).pending, null);
});

test('telegram: пульт — ссылка на файл из своего чата качается, чужой чат не слушаем; встало — сказать', async (t) => {
  const { tg, calls, sent } = await telegramRig(t);
  const asked = [];
  tg.download = async (what) => {
    asked.push(what);
    if (what.url?.includes('example.com')) throw Object.assign(new Error('не тот сайт'), { reason: 'site' });
    return { title: 'Game' };
  };
  let round = 0;
  tg.reply = (method) => {
    if (method !== 'getUpdates') return undefined;
    round++;
    if (round > 1) { tg.download = null; return []; }
    return [
      { update_id: 10, message: { chat: { id: 7, type: 'private' }, text: 'https://mega.nz/file/x#k' } },
      { update_id: 11, message: { chat: { id: 42, type: 'private' }, text: 'глянь https://mega.nz/file/x#k и https://example.com/post/1' } },
      { update_id: 12, message: { chat: { id: 42, type: 'private' }, text: 'привет' } },
    ];
  };
  await tg.poll();
  assert.deepStrictEqual(asked, [{ url: 'https://mega.nz/file/x#k' }, { url: 'https://example.com/post/1' }], 'чужой чат не слушаем');
  const texts = sent().map((c) => c.body.text);
  assert.match(texts[0], /Качаю: <b>Game<\/b>/);
  assert.match(texts[1], /Качаю по ссылке на файл .* mega, gofile, pixeldrain/);
  assert.match(texts[2], /Пришлите ссылку на файл с игрой/);
  assert.strictEqual(await tg.getJson('telegram_offset'), 13, 'после перезапуска те же сообщения не придут');
  // Другой бот — его номера сообщений свои: прежний номер забываем
  tg.tokenChanged();
  // Строку база стирает сама по себе, ответа tokenChanged не ждёт: под соседним файлом тестов одного хода цикла мало
  for (let i = 0; i < 400 && await tg.getJson('telegram_offset', 'gone') !== 'gone'; i++) await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual(await tg.getJson('telegram_offset', 'gone'), 'gone');
  assert.strictEqual(tg.offset, 0);
  // Сбор встал — бот так и говорит; капча — со звуком: её ждут 10 минут
  await tg.downloadStage({ stage: 'captcha', title: 'G', captcha: 'mega.nz' });
  await tg.downloadStage({ stage: 'error', title: 'G', error: 'volumes' });
  assert.match(sent().at(-2).body.text, /mega\.nz просит капчу/);
  assert.strictEqual(sent().at(-2).body.disable_notification, false);
  assert.match(sent().at(-1).body.text, /выложена частями/);
  for (const [error, text] of [['captcha', /капчу не решили/], ['stale', /сервер перезапускался/], ['empty', /не нашёл по ссылке/]]) {
    await tg.downloadStage({ stage: 'error', title: 'G', error });
    assert.match(sent().at(-1).body.text, text, error);
  }
  assert.ok(calls.every((c) => c.method !== 'answerCallbackQuery'), 'кнопок под сообщениями нет');
});

test('«Загрузить» по ссылке: файлообменник из списка, название и версия — из окна; чужие сайты и подделки адреса — нет', async (t) => {
  const downloads = require('../src/services/downloads.js');
  const myjd = require('../src/services/myjd.js');
  const sent = [];
  t.mock.method(myjd, 'send', async (...args) => { sent.push(args); return { started: true }; });
  // Страницы сайтов и подделки адреса — не ссылка на файл
  for (const url of ['https://store.steampowered.com/app/1', 'https://mega.nz.evil.test/file/x', 'https://evil.test/?u=https://mega.nz/file/x', 'javascript:alert(1)']) {
    await assert.rejects(downloads.startFrom({ url }, 'tg'), (e) => e.reason === 'site', url);
  }
  assert.strictEqual(sent.length, 0, 'в JDownloader ничего не ушло');
  // Ссылка на файл: только https, известный файлообменник, без логина и пароля в адресе; ключ — по хешу адреса
  // (у mega ключ шифрования после #), название — из окна игры, иначе из имени файла
  const mega = 'https://mega.nz/file/AbCd1234#KeyKeyKey';
  const started = await downloads.startUrl(mega, { title: 'Lantern Witch', version: 'V1.2', game: 'Own_Game' }, 'web');
  assert.deepStrictEqual([started.started, started.title, started.update, started.key.replace(/[0-9a-f]{12}$/, 'H')], [true, 'Lantern Witch', true, 'link:H']);
  assert.deepStrictEqual(sent.at(-1), [mega, 'Lantern Witch', started.key, { version: 'V1.2', target: 'Own_Game', via: 'web', passwords: [] }]);
  assert.strictEqual((await downloads.fromLink(mega)).key, started.key, 'та же ссылка — тот же ключ');
  assert.notStrictEqual((await downloads.fromLink('https://mega.nz/file/AbCd1234#Other')).key, started.key, 'ключ шифрования — часть ссылки');
  assert.strictEqual((await downloads.fromLink('https://pixeldrain.com/u/Lantern_Witch-v1.2.7z')).title, 'Lantern Witch v1.2', 'без названия — имя файла, без расширения');
  assert.strictEqual((await downloads.fromLink('https://gofile.io/')).title, 'gofile.io', 'нет и имени файла — хост');
  for (const url of ['https://gofile.io/d/abc123', 'https://pixeldrain.com/u/abc', 'https://drive.google.com/file/d/1/view', 'https://download.mediafire.com/x/y.zip',
    'https://workupload.com/file/a', 'https://datanodes.to/a/b', 'https://buzzheavier.com/a', 'https://bzzhr.to/a', 'https://mixdrop.ag/f/a', 'https://krakenfiles.com/view/a/file.html', 'https://files.fm/u/a']) {
    assert.ok((await downloads.fromLink(url)).key.startsWith('link:'), url);
  }
  for (const url of ['http://mega.nz/file/a#b', 'https://evil.test/file.zip', 'https://mega.nz.evil.test/file/a', 'https://evilmega.nz/file/a', 'https://user:pass@mega.nz/file/a',
    'https://mega.nz:8443/file/a', 'https://127.0.0.1/file.zip', 'https://evil.test/?u=https://mega.nz/file/a', 'ftp://mega.nz/a', 'mega.nz/file/a', '']) {
    await assert.rejects(downloads.startUrl(url, {}, 'tg'), (e) => e.reason === 'site', url);
  }
  // Название с угловыми скобками и версия с мусором — как у остальных загрузок
  assert.deepStrictEqual(await downloads.fromLink('https://gofile.io/d/abc', { title: '<b>Game</b>\n', version: 'v1.0 <x>' }).then((x) => [x.title, x.version, x.target]), ['bGame/b', 'v1.0 x', '']);
});

test('telegram: несколько адресов библиотеки в сообщениях', async (t) => {
  const { tg } = await telegramRig(t, { chat: null });
  const lib = async () => (await tg.prefs()).library;
  // Разбор: до 5 разных, «/» один, не адреса — прочь, одно старое значение живёт как раньше
  await tg.savePrefs({ library: 'http://192.168.1.40 http://192.168.1.40/ ftp://x.y нет https://a.example.com// http://100.64.0.1:3000/' });
  assert.strictEqual(await lib(), 'http://192.168.1.40/ https://a.example.com/ http://100.64.0.1:3000/');
  await tg.savePrefs({ library: 'http://1.1.1.1 http://2.2.2.2 http://3.3.3.3 http://4.4.4.4 http://5.5.5.5 http://6.6.6.6' });
  assert.strictEqual((await lib()).split(' ').length, 5);
  // Что не разбирает new URL (порт, скобка, процент), выбрасываем: иначе libraryLine с двумя адресами падал бы
  await tg.savePrefs({ library: 'http://a.example.com:99999 http://[ http://% http://good.example.com' });
  assert.strictEqual(await lib(), 'http://good.example.com/');
  await tg.savePrefs({ library: 'http://192.168.1.40 http://bad.example.com:99999 https://ok.example.com/' });
  assert.strictEqual(await lib(), 'http://192.168.1.40/ https://ok.example.com/');
  await tg.libraryLine(await tg.texts());
  await tg.savePrefs({ library: 'http://192.168.1.40/' });
  assert.strictEqual(await lib(), 'http://192.168.1.40/');
  const t0 = await tg.texts();
  assert.strictEqual(await tg.libraryLine(t0), `\n<a href="http://192.168.1.40/">${t0.open}</a>`, 'один адрес — как было');
  // «Подключить»: адрес страницы впереди, остальные на месте
  await tg.savePrefs({ library: 'http://192.168.1.40/ https://lib.example.com/' });
  await tg.startLink({ lang: 'ru', library: 'http://100.64.0.1:3000/' });
  assert.strictEqual(await lib(), 'http://100.64.0.1:3000/ http://192.168.1.40/ https://lib.example.com/');
  await tg.startLink({ lang: 'ru', library: 'https://lib.example.com/' });
  assert.strictEqual(await lib(), 'https://lib.example.com/ http://100.64.0.1:3000/ http://192.168.1.40/', 'уже был — не дублируется, встаёт первым');
  const t1 = await tg.texts();
  assert.strictEqual(await tg.libraryLine(t1), `\n${t1.open}: <a href="https://lib.example.com/">lib.example.com</a>, <a href="http://100.64.0.1:3000/">100.64.0.1:3000</a>, <a href="http://192.168.1.40/">192.168.1.40</a>`);
  // Пусто — ссылки в сообщениях нет
  await tg.savePrefs({ library: '' });
  assert.strictEqual(await lib(), '');
  assert.strictEqual(await tg.libraryLine(t1), '');
});

test('моменты: версия игры — папка: «Обновить игру» новой версией и патчем делают точку посреди сцены stale, включение перевода — нет', async (t) => {
  const { createMarkStore, folderRev } = require('../src/utils/marks.js');
  const { TranslateService } = require('../src/services/translate.js');
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const rig = await uploadRig(t);
  const g = path.join(rig.gamesDir, 'G', 'www');
  await fsp.mkdir(path.join(g, 'data'), { recursive: true });
  await fsp.writeFile(path.join(g, 'index.html'), 'game');
  await fsp.writeFile(path.join(g, 'data', 'Map001.json'), 'jp');
  rig.svc.refreshGame = async () => ({});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createMarkStore(dir, { revOf: folderRev(rig.gamesDir) });
  const point = async () => (await store.create('G', { kind: 'auto', why: 'exit', mid: true, label: 'Реплика', value: '{"e":1}' })).id;
  const stale = async (id) => !!(await store.list('G')).find((m) => m.id === id).stale;
  const upload = async (meta) => {
    const file = Buffer.from(meta.fingerprint);
    const { body } = await rig.start({ ...meta, size: file.length, target: 'G' });
    await rig.chunk(body.id, 0, file);
    await rig.until(async () => (await rig.status(body.id)).state === 'done', meta.name);
  };

  // Включили перевод: словарь и выбор языка — в базе, папка игры та же
  const first = await point();
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec(`CREATE TABLE game_translation (id TEXT PRIMARY KEY, lang TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, engine TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0,
    check_at INTEGER NOT NULL DEFAULT 0, check_result TEXT NOT NULL DEFAULT '')`);
  const tl = new TranslateService();
  tl.setDependencies({ dbService: { get: () => db }, gamesDir: rig.gamesDir });
  tl.enqueue = () => {};                            // сам перевод (службы, сеть) здесь не нужен
  tl.status = async () => ({});
  await tl.setLang('G', 'ru');
  assert.strictEqual(await stale(first), false, 'перевод — та же версия игры');

  // Патч (копия из жёстких ссылок и замена папки) — версия другая
  rig.entries = [{ path: 'Patch/www/data/Map001.json', size: 2, encrypted: false }];
  rig.extract = async (out) => {
    await fsp.mkdir(path.join(out, 'Patch', 'www', 'data'), { recursive: true });
    await fsp.writeFile(path.join(out, 'Patch', 'www', 'data', 'Map001.json'), 'en');
  };
  await upload({ name: 'Patch.zip', fingerprint: 'rev1', mode: 'patch' });
  assert.strictEqual(await stale(first), true, 'после патча');

  // Новая версия целиком — тоже
  const second = await point();
  assert.strictEqual(await stale(second), false);
  rig.entries = null;
  rig.extract = null;
  // Прежняя версия уходит в _old/G/<секунда>: вторая замена в ту же секунду считала бы себя уже сделанной
  await new Promise((r) => setTimeout(r, 1100));
  await upload({ name: 'G_v2.zip', fingerprint: 'rev2' });
  assert.strictEqual(await stale(second), true, 'после новой версии');
});

test('распаковка: игра не на MV/MZ — ошибка называет её движок, а не «нет папки www»', async (t) => {
  const { otherEngine } = require('../src/utils/archive.js');
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'engine-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const put = async (rel) => { await fsp.mkdir(path.dirname(path.join(root, rel)), { recursive: true }); await fsp.writeFile(path.join(root, rel), 'x'); };
  await put('vx/Jade_Watch Paradox/Game.exe');
  await put('vx/Jade_Watch Paradox/Game.rgss3a');
  await put('wolf/Game/Data.wolf');
  await put('renpy/Game/renpy/__init__.py');
  await put('unity/Game/UnityPlayer.dll');
  await put('mv/Game/www/index.html');
  await put('vxopen/Game/Data/Actors.rvdata2');
  await put('r2k/Game/RPG_RT.exe');
  assert.deepStrictEqual(await otherEngine(path.join(root, 'vx')), ['RPG Maker VX Ace', 'VX', 'XP']);
  assert.deepStrictEqual(await otherEngine(path.join(root, 'wolf')), ['WOLF RPG Editor']);
  assert.deepStrictEqual(await otherEngine(path.join(root, 'renpy')), ["Ren'Py"]);
  assert.deepStrictEqual(await otherEngine(path.join(root, 'unity')), ['Unity']);
  assert.strictEqual(await otherEngine(path.join(root, 'mv')), null);
  assert.deepStrictEqual(await otherEngine(path.join(root, 'vxopen')), ['RPG Maker VX Ace', 'VX', 'XP'], 'незашифрованный VX Ace (переводы)');
  assert.deepStrictEqual(await otherEngine(path.join(root, 'r2k')), ['RPG Maker 2000', '2003']);
  // Настоящий сервис загрузки: архив с обрывком VX Ace (один .rgss3a, ни Game.ini, ни настоящего архива) — отказ
  // rgss-incomplete, есть ядро или нет; архив из «Входящих» не стёрт
  const rig = await uploadRig(t);
  rig.entries = [{ path: 'Jade Watch Paradox/Game.rgss3a', size: 10, encrypted: false }];
  rig.extract = async (out) => {
    await fsp.mkdir(path.join(out, 'Jade Watch Paradox'), { recursive: true });
    await fsp.writeFile(path.join(out, 'Jade Watch Paradox', 'Game.rgss3a'), 'x');
  };
  const inboxDir = path.join(path.dirname(rig.dir), '_inbox');
  await fsp.mkdir(inboxDir, { recursive: true });
  const file = path.join(inboxDir, 'Jade_Watch_Paradox_20210314_Final.zip');
  await fsp.writeFile(file, 'zip');
  const id = await rig.svc.importFile(file);
  await rig.until(async () => (await rig.svc.status(id))?.state === 'error', 'ошибка');
  assert.strictEqual((await rig.svc.status(id)).reason, 'rgss-incomplete');
  assert.match((await rig.svc.status(id)).error, /^В архиве часть игры на RPG Maker VX Ace, VX или XP \(перевод или патч\): нет Game\.ini или файла скриптов$/);
  assert.ok(!fs.existsSync(file), 'из «Входящих» ушёл');
  assert.ok(fs.readdirSync(path.join(inboxDir, '_failed')).some((f) => f.endsWith('-Jade_Watch_Paradox_20210314_Final.zip')), 'и не стёрт — в _inbox/_failed');
});

// Ядро RGSS для тестов загрузки (rgss/core.js): маленькие поддельные файлы и свои пины — сверка та же, что у настоящего.
// none — каталога нет: ядро «не установлено» (как если бы файлы ядра убрали). После теста — снова настоящее
async function fakeRgssCore(t, { none = false } = {}) {
  const crypto = require('crypto');
  const zlib = require('zlib');
  const core = require('../src/rgss/core.js');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rgss-core-'));
  t.after(async () => { core.configure(); await fsp.rm(dir, { recursive: true, force: true }); });
  if (none) {
    core.configure({ dir: path.join(dir, 'нет') });
    return core;
  }
  const js = Buffer.from('// не настоящее ядро\n');
  const wasm = Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), crypto.randomBytes(256)]);
  await fsp.writeFile(path.join(dir, 'mkxp-z_libretro.js'), js);
  await fsp.writeFile(path.join(dir, 'mkxp-z_libretro.wasm.gz'), zlib.gzipSync(wasm));
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  core.configure({ dir, pin: { js: sha(js), wasm: sha(wasm), wasmBytes: wasm.length } });
  return core;
}

// Файлы папки (пути от неё) и их sha256 — «байт в байт»
function treeSums(dir, rel = '') {
  const crypto = require('crypto');
  const out = {};
  for (const d of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${d.name}` : d.name;
    if (d.isDirectory()) Object.assign(out, treeSums(dir, r));
    else out[r] = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, r))).digest('hex');
  }
  return out;
}

test('распаковка: игра на RPG Maker VX Ace — в библиотеку вся папка с Game.ini байт в байт; руководство manual/index.html не делает её «MV»', async (t) => {
  const crypto = require('crypto');
  const fx = require('../src/utils/rgssFixture.js');
  assert.strictEqual(await (await fakeRgssCore(t)).ready(), true);
  const rig = await uploadRig(t);
  // Как пакуют сайты: папка игры с Game.ini, рядом — Game.exe, библиотека RGSS и руководство с index.html
  const src = await fsp.mkdtemp(path.join(os.tmpdir(), 'rgss-src-'));
  t.after(() => fsp.rm(src, { recursive: true, force: true }));
  fx.makeGame(path.join(src, 'Crysalis'), { engine: 'vxace', title: 'Crysalis', rtp: 'RPGVXAce', extra: {
    'Graphics/Titles1/Title.png': crypto.randomBytes(300), 'Audio/BGM/Theme.ogg': crypto.randomBytes(2000),
    'manual/index.html': '<html>manual</html>', 'Game.exe': 'MZ', 'System/RGSS300.dll': 'dll', 'Save01.rvdata2': 'author save' } });
  rig.entries = Object.keys(treeSums(src)).map((f) => ({ path: f, size: fs.statSync(path.join(src, f)).size, encrypted: false }));
  rig.extract = (out) => fsp.cp(src, out, { recursive: true });
  const file = crypto.randomBytes(1024);
  const { id } = (await rig.start({ name: 'Crysalis.zip', size: file.length, fingerprint: 'rgss1' })).body;
  await rig.chunk(id, 0, file);
  await rig.svc.jobs.get(id);
  const done = await rig.status(id);
  assert.strictEqual(done.state, 'done', done.error);
  assert.deepStrictEqual(rig.added, ['Crysalis']);
  assert.deepStrictEqual(treeSums(path.join(rig.gamesDir, 'Crysalis')), treeSums(path.join(src, 'Crysalis')),
    'вся папка с Game.ini — и Game.exe, и dll, и руководство, и сейв автора — как в архиве');
});

test('распаковка: игра на RPG Maker VX без ядра — отказ rgss-core, в библиотеку не переезжает; ядро есть — other-engine называет и XP/VX/VX Ace', async (t) => {
  const crypto = require('crypto');
  const fx = require('../src/utils/rgssFixture.js');
  await fakeRgssCore(t, { none: true });
  const rig = await uploadRig(t);
  const file = crypto.randomBytes(1024);
  let n = 0;
  const upload = async () => {
    const { id } = (await rig.start({ name: `Aether${++n}.zip`, size: file.length, fingerprint: 'rgss2' })).body;
    await rig.chunk(id, 0, file);
    await rig.svc.jobs.get(id);
    return rig.status(id);
  };
  rig.extract = async (out) => { fx.makeGame(path.join(out, 'Aetherion'), { engine: 'vx', title: 'Aetherion', archiveOnly: true }); };
  const refused = await upload();
  assert.deepStrictEqual([refused.state, refused.reason], ['error', 'rgss-core']);
  assert.match(refused.error, /^Игры на RPG Maker VX Ace, VX и XP здесь пока не запускаются: движок для них не установлен$/);
  assert.deepStrictEqual(rig.added, []);
  assert.deepStrictEqual(fs.readdirSync(rig.gamesDir), [], 'папки в библиотеке нет');
  // Ядро на месте — та же игра проходит, а отказ другим движкам называет и XP / VX / VX Ace
  await fakeRgssCore(t);
  assert.strictEqual((await upload()).state, 'done');
  assert.deepStrictEqual(rig.added, ['Aether2']);
  rig.extract = async (out) => { await fsp.mkdir(path.join(out, 'Game'), { recursive: true }); await fsp.writeFile(path.join(out, 'Game', 'UnityPlayer.dll'), 'x'); };
  const unity = await upload();
  assert.deepStrictEqual([unity.reason, unity.params], ['other-engine', { engine: ['Unity'], rgss: true }]);
  assert.match(unity.error, /^Это игра на Unity — библиотека запускает игры на RPG Maker MV, MZ, VX Ace, VX и XP$/);
});

test('распаковка: архив под паролем — сначала пароли, заданные при загрузке по ссылке; не подошёл ни один — спросить человека', async () => {
  const { UploadService } = require('../src/services/uploads.js');
  const u = Object.create(UploadService.prototype);
  const tried = [];
  u.tools = {
    list: async () => [{ path: 'game/Game.exe', size: 1, encrypted: true }],
    test: async (file, pw) => { tried.push(pw); if (pw !== 'Esan') throw new Error('Wrong password'); },
  };
  assert.strictEqual(await u.knownPassword('/x/a.rar', ['nope', 'Esan']), 'Esan');
  assert.deepStrictEqual(tried, ['nope', 'Esan'], 'по очереди, пока не подойдёт');
  // Проверяем один самый маленький зашифрованный файл, а не весь архив
  const only = [];
  u.tools.list = async () => [{ path: 'g/big.bin', size: 9e9, encrypted: true }, { path: 'g/a.json', size: 10, encrypted: true }, { path: 'g/z', size: 1, encrypted: false }];
  u.tools.test = async (file, pw, one) => { only.push(one); if (pw !== 'secret') throw new Error('Wrong password'); };
  assert.strictEqual(await u.knownPassword('/x/a.zip', ['secret']), 'secret');
  assert.deepStrictEqual([...new Set(only)], ['g/a.json']);
  // Список зашифрован — 7-Zip без пароля не открывает архив вовсе: пароль проверяет чтение списка
  u.tools.list = async (file, pw) => { if (pw !== 'secret') throw Object.assign(new Error('Wrong password'), { password: true }); return []; };
  u.tools.test = async () => { throw new Error('не должен: хватает списка'); };
  assert.strictEqual(await u.knownPassword('/x/a.7z', ['nope', 'secret']), 'secret', 'неподошедший пропускаем');
  u.tools.list = async () => { throw Object.assign(new Error('Wrong password'), { password: true }); };
  assert.strictEqual(await u.knownPassword('/x/a.7z', ['nope']), '', 'ни один не подошёл — спросить человека');
  assert.strictEqual(await u.knownPassword('/x/a.7z', []), '', 'пробовать нечего — спросить человека');
  // Не под паролем — ничего не пробуем
  u.tools.list = async () => [{ path: 'a', size: 1, encrypted: false }];
  u.tools.test = async () => { throw new Error('не должен'); };
  assert.strictEqual(await u.knownPassword('/x/a.zip', ['Esan']), '');
});

test('Telegram: без записанного языка — английский; причины по коду, без русского текста сервера', async (t) => {
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { TelegramService } = require('../src/services/telegram.js');
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  t.after(() => db.close());
  await db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  const tg = new TelegramService();
  tg.token = 'TEST-TOKEN';
  tg.envChat = '100';
  tg.gapMs = 0;
  tg.sql = () => db;
  const sent = [];
  tg.deliver = async (kind, text) => { sent.push(text); return true; };
  assert.strictEqual((await tg.prefs()).lang, 'en', 'TELEGRAM_CHAT_ID: «Подключить» не нажимали');
  tg.download = async () => { throw Object.assign(new Error('Игры нет в библиотеке'), { reason: 'game-gone' }); };
  await tg.startDownload({ url: 'x' });
  await tg.downloadStage({ stage: 'error', title: 'G', error: 'Сбой у JDownloader' });
  assert.ok(sent.length === 2 && sent.every((x) => !/[а-яё]/i.test(x)), JSON.stringify(sent));
  // По-русски — слова самого сервера: они точнее
  await tg.savePrefs({ lang: 'ru' });
  await tg.startDownload({ url: 'x' });
  await tg.downloadStage({ stage: 'error', title: 'G', error: 'Сбой у JDownloader' });
  assert.ok(sent[2].includes('Игры нет в библиотеке') && sent[3].includes('Сбой у JDownloader'), JSON.stringify(sent));
  // Telegram недоступен: причина кодом — окно в «Настройках» пишет её на языке человека
  tg.botName = '';
  tg.fetch = async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
  const st = await tg.status();
  assert.deepStrictEqual([st.reason, st.params], ['tg-offline', { detail: 'ENOTFOUND' }]);
  assert.match(st.error, /нет связи с Telegram/);
});

test('JDownloader: пустышки вместо файлов уходят из захвата ссылок; у пакета с тем же именем берётся незавершённый', async () => {
  const { MyJdService } = require('../src/services/myjd.js');
  const svc = new MyJdService();
  svc.sleep = async () => {};
  const removed = [];
  let links = [{ uuid: 1, name: 'Blocked by!Cloudflare Site-Protection', host: 'linkcrawlerretry', availability: 'UNKNOWN' }, { uuid: 2, name: 'No valid account found!someone', host: 'linkcrawlerretry', availability: 'UNKNOWN' }, { uuid: 3, name: 'readme.txt', host: 'x', availability: 'ONLINE' }];
  svc.call = async (acc, action, params) => {
    if (action === '/linkgrabberv2/queryPackages') return [{ name: 'Game', uuid: 9 }];
    if (action === '/linkgrabberv2/queryLinks') return links.filter((l) => !removed.includes(l.uuid));
    if (action === '/linkgrabberv2/removeLinks') { removed.push(...params[0]); return null; }
    if (action === '/linkgrabberv2/isCollecting') return false;
    return null;
  };
  const acc = { folder: '' };
  const r = await svc.collect(acc, 'https://x/', 'Game', 'Game');
  assert.deepStrictEqual(removed, [1, 2]);
  assert.strictEqual(r.sent, 0);
  assert.ok(!r.account, 'это не вопрос про аккаунт');
  // Одни пустышки — ответ «ничего», а не вопрос про аккаунт
  removed.length = 0;
  links = links.slice(0, 2);
  const only = await svc.collect(acc, 'https://x/', 'Game', 'Game');
  assert.deepStrictEqual([only.found, only.account], [0, undefined]);
  // Ход загрузки: старый завершённый пакет с тем же именем не считается новым
  const prog = new MyJdService();
  prog.setDependencies({ file: '', uploads: { inboxStatus: async () => null }, inbox: { files: async () => [] } });
  prog.jdCache = null;
  prog.jdPackages = async () => [{ name: 'Tail; Remaster', saveTo: '/in', finished: true, bytesLoaded: 9, bytesTotal: 9 }, { name: 'Tail: Remaster', saveTo: '/in', bytesLoaded: 3, bytesTotal: 9 }];
  await prog.saveJob({ key: '7', title: 'Tail: Remaster', packageName: 'Tail: Remaster', folder: '/in', stage: 'download', names: ['Tail.rar'], started: 1 });
  const step = await prog.advance((await prog.loadJobs()).get('7'), {});
  assert.deepStrictEqual([step.stage, step.loaded], ['download', 3]);
});

test('новая версия при загрузке: патч, демо, DLC и мод не предлагают заменить полную игру; вся игра и новое демо — предлагают', () => {
  const { newVersionMatches } = require('../src/utils/audit.js');
  const rows = [
    { id: 'Moon Game v1.0', title: 'Moon Game', link: 'https://store.steampowered.com/app/1234567' },
    { id: 'Demo Lord v1', title: 'Demo Lord', link: '' },
    { id: 'Star Demo v1', title: 'Star', link: '' },
  ];
  const ids = (title) => newVersionMatches(rows, { title }).map((m) => m.row.id);
  for (const title of ['Moon Game Demo', 'Moon Game v1.0 English patch', 'Moon_Game_DLC', 'Moon Game (demo)', 'Moon Game Trial', 'Moon Game 体験版']) {
    assert.deepStrictEqual(ids(title), [], title);
  }
  for (const title of ['Moon Game v1.1', 'Moon Game v1.1 patched', 'Moon Game English']) assert.deepStrictEqual(ids(title), ['Moon Game v1.0'], title);
  assert.deepStrictEqual(ids('Demo Lord v2'), ['Demo Lord v1']);
  assert.deepStrictEqual(ids('Star Demo v2'), ['Star Demo v1']);
});

test('новая версия при загрузке: то же название без версии, страница в Steam или на itch.io; другая часть серии и другое издание — не она', () => {
  const { newVersionMatches } = require('../src/utils/audit.js');
  const steam = (id) => `https://store.steampowered.com/app/${id}`;
  const rows = [
    { id: 'Stonemere-2.3', title: 'ストーンミア', link: '', lastPlayed: 5 },
    { id: 'Moon Flower v1.1', title: 'Moon Flower', link: '' },
    { id: 'Moon Flower 2 v1.0', title: 'Moon Flower 2', link: '' },
    { id: 'Star Quest 2 v1.0', title: 'Star Quest', link: '' },
    { id: 'Coded', title: 'Coded Game', link: steam(1234567) },
    { id: 'Threaded', title: 'Threaded Game', link: 'https://moon-studio.itch.io/threaded-game' },
    { id: 'ZQX', title: 'ZQX', link: '' },
    // Вторая карточка: «_1» не номер серии
    { id: 'Sunset_1', title: 'Sunset Tale', link: '' },
    { id: 'Twin v1', title: 'Twin City', link: '', lastPlayed: 1 },
    { id: 'Twin v2', title: 'Twin City', link: '', lastPlayed: 9 },
  ];
  const ids = (title, link) => newVersionMatches(rows, { title, link }).map((m) => [m.row.id, m.why]);

  // Папка помнит прошлый архив, даже если игра зовёт себя иначе
  assert.deepStrictEqual(ids('Stonemere_v2.5'), [['Stonemere-2.3', 'name']]);
  assert.deepStrictEqual(ids('Moon_Flower_v1.2'), [['Moon Flower v1.1', 'name']]);
  assert.deepStrictEqual(ids('Moon Flower 2 v1.3'), [['Moon Flower 2 v1.0', 'name']]);
  assert.deepStrictEqual(ids('Other Title', `${steam(1234567)}/Coded_Game/`), [['Coded', 'page']]);
  assert.deepStrictEqual(ids('Whatever', 'https://Moon-Studio.itch.io/Threaded-Game/devlog/5'), [['Threaded', 'page']]);
  // Копий две: первой — та, во что играли позже
  assert.deepStrictEqual(ids('Twin City v3').map(([id]) => id), ['Twin v2', 'Twin v1']);

  // Чужие: другая часть серии в любую сторону, другое слово, короткое имя
  for (const near of ['Moon Flower 3 v1.0', 'Moon Flower 1', 'Moon Flower Night', 'Moon', 'ZQX v2', 'Sunset 1']) assert.deepStrictEqual(ids(near), [], near);
  // Название и папка расходятся номером: неясно, какая это часть
  assert.deepStrictEqual(ids('Star Quest v1.0'), []);
  // Одно название, а страницы разные — другое издание
  const edition = [{ id: 'Same Name', title: 'Same Name', link: steam(1111111) }, { id: 'Thread Name', title: 'Thread Name', link: 'https://moon-studio.itch.io/x' }];
  assert.deepStrictEqual(newVersionMatches(edition, { title: 'Same Name', link: steam(2222222) }), []);
  assert.deepStrictEqual(newVersionMatches(edition, { title: 'Thread Name', link: 'https://moon-studio.itch.io/y' }), []);
});

test('новая версия при загрузке: том архива без хвоста, ссылка только для чтения не предлагается, ответ — с названием для показа', async (t) => {
  const fs = require('fs');
  const os = require('os');
  const uploads = require('../src/services/uploads.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'match-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const saved = uploads.gamesDir;
  uploads.gamesDir = root;
  t.after(() => { uploads.gamesDir = saved; });
  fs.mkdirSync(path.join(root, 'Moon v1.0'));
  fs.symlinkSync(path.join(root, 'Moon v1.0'), path.join(root, 'Star v1.0'));
  const rows = [{ id: 'Moon v1.0', title: 'Moon Flower v1.0', cover: 'c.jpg' }, { id: 'Star v1.0', title: 'Star Tale' }];
  assert.deepStrictEqual(await uploads.versionMatch(rows, { name: 'Moon_v1.1.part1.rar' }), { id: 'Moon v1.0', title: 'Moon Flower', cover: 'c.jpg', why: 'name' });
  assert.strictEqual(await uploads.versionMatch(rows, { name: 'Star v1.1.zip' }), null);
  assert.strictEqual(await uploads.versionMatch(rows, { name: 'Moon v1.1.txt' }), null);
});

test('ревизия: «Не дубликат» снимает пару и в цепочке; остальные пары остаются, каждая со своей причиной', () => {
  const { duplicateGroups, pairKey } = require('../src/utils/audit.js');
  const steam = (id) => `https://store.steampowered.com/app/${id}`;
  const rows = [
    { id: 'A', title: 'Some Game' }, { id: 'B', title: 'Some Game', link: steam(1111111) }, { id: 'C', title: 'Third', link: steam(1111111) },
  ];
  const pairs = (no) => duplicateGroups(rows, no).flatMap((g) => g.pairs.map((p) => [p.games.map((x) => x.id).join('+'), p.why.join()]));
  assert.deepStrictEqual(pairs(), [['A+B', 'name'], ['B+C', 'page']]);
  assert.deepStrictEqual(pairs(new Set([pairKey('B', 'A')])), [['B+C', 'page']], 'порядок в паре не важен');
  assert.deepStrictEqual(duplicateGroups(rows, new Set([pairKey('A', 'B')])).map((g) => g.games.map((x) => x.id)), [['B', 'C']], 'A больше не в группе');
  assert.deepStrictEqual(duplicateGroups(rows, new Set([pairKey('A', 'B'), pairKey('B', 'C')])), []);
});

// Две копии одной игры в библиотеке на диске, с сейвами где надо
async function copiesRig(t) {
  const fs = require('fs');
  const { createCopies } = require('../src/services/copies.js');
  const rig = await libraryRig(t);
  const { lib, root, trash, folder } = rig;
  const savesDir = path.join(root, '_saves');
  fs.mkdirSync(savesDir, { recursive: true });
  folder('Moon v1', 'Moon Flower');
  folder('Moon v2', 'Moon Flower');
  await lib.syncDatabase();
  const put = (id, name, text = 'save') => {
    fs.mkdirSync(path.join(savesDir, id), { recursive: true });
    fs.writeFileSync(path.join(savesDir, id, name), text);
  };
  const copies = createCopies({ db: () => lib.get(), trash, savesDir, gamesDir: root });
  const state = () => ({
    v1: fs.existsSync(path.join(root, 'Moon v1')), v2: fs.existsSync(path.join(root, 'Moon v2')),
    saves: fs.readdirSync(savesDir).filter((n) => !n.startsWith('.')).sort().map((d) => `${d}/${fs.statSync(path.join(savesDir, d)).isDirectory() ? fs.readdirSync(path.join(savesDir, d)).join() : ''}`),
  });
  return { ...rig, savesDir, put, copies, state };
}

test('склейка: время складывается, пустое заполняется, своё не трогаем; сейвы и моменты переезжают к копии без своих; вторая — в корзине', async (t) => {
  const { lib, root, trash, row, put, savesDir, copies, state, fs } = await copiesRig(t);
  await lib.get().run(`UPDATE games SET playtime = 100, status = 'playing', rating = 0, notes = '', lists = '[]' WHERE id = 'Moon v2'`);
  await lib.get().run(`UPDATE games SET playtime = 50, status = 'done', rating = 4, notes = 'заметка', lists = '["Лучшее"]', progress = '{"level":3}', favorite = 1 WHERE id = 'Moon v1'`);
  put('Moon v1', 'RPG%20File1.json', 'мой сейв');
  for (const dir of ['.marks', '.history', '.journal']) {
    fs.mkdirSync(path.join(savesDir, dir, 'Moon v1'), { recursive: true });
    fs.writeFileSync(path.join(savesDir, dir, 'Moon v1', 'x.json'), dir);
  }

  const info = await copies.plan('Moon v1', 'Moon v2');
  assert.deepStrictEqual(info.plans['Moon v2'], { keep: 'Moon v2', drop: 'Moon v1', playtime: 150, carries: ['rating', 'notes', 'lists'], saves: 'move' });
  assert.strictEqual(info.plans['Moon v1'].saves, 'none');
  assert.deepStrictEqual(state().saves, ['Moon v1/RPG%20File1.json'], 'показ плана ничего не меняет');

  const res = await copies.merge('Moon v2', 'Moon v1');
  assert.strictEqual(res.saves, 'move');
  const kept = await row('Moon v2');
  assert.deepStrictEqual([kept.playtime, kept.status, kept.rating, kept.notes, kept.lists, kept.progress, kept.favorite],
    [150, 'playing', 4, 'заметка', '["Лучшее"]', '{"level":3}', 1]);
  assert.strictEqual(await row('Moon v1'), undefined);
  assert.strictEqual(fs.readFileSync(path.join(savesDir, 'Moon v2', 'RPG%20File1.json'), 'utf8'), 'мой сейв');
  for (const dir of ['.marks', '.history', '.journal']) assert.strictEqual(fs.readFileSync(path.join(savesDir, dir, 'Moon v2', 'x.json'), 'utf8'), dir);
  assert.ok(!fs.existsSync(path.join(savesDir, 'Moon v1')));

  // Корзина: копия возвращается целиком, со своей строкой
  const [item] = await trash.list();
  assert.strictEqual(item.key, res.trashKey);
  await trash.restore(res.trashKey);
  assert.strictEqual((await row('Moon v1')).playtime, 0, 'время уже у оставшейся');
  assert.ok(fs.existsSync(path.join(root, 'Moon v1', 'data', 'System.json')));
});

test('склейка: сейвы у обеих — не смешиваем: сейвы оставшейся те же, а другая в корзине вернётся со своими', async (t) => {
  const { row, put, savesDir, trash, copies, state, fs } = await copiesRig(t);
  put('Moon v1', 'RPG%20File1.json', 'первое прохождение');
  put('Moon v2', 'RPG%20File1.json', 'второе прохождение');
  assert.strictEqual((await copies.plan('Moon v1', 'Moon v2')).plans['Moon v2'].saves, 'both');
  const res = await copies.merge('Moon v2', 'Moon v1');
  assert.strictEqual(res.saves, 'both');
  assert.strictEqual(fs.readFileSync(path.join(savesDir, 'Moon v2', 'RPG%20File1.json'), 'utf8'), 'второе прохождение');
  assert.strictEqual(fs.readFileSync(path.join(savesDir, 'Moon v1', 'RPG%20File1.json'), 'utf8'), 'первое прохождение', 'сейвы второй копии на месте');
  await trash.restore(res.trashKey);
  assert.ok(await row('Moon v1'));
  assert.deepStrictEqual(state().saves, ['Moon v1/RPG%20File1.json', 'Moon v2/RPG%20File1.json']);
});

test('склейка: только моменты у оставшейся — сейвы другой не переезжают, два прохождения не смешиваем', async (t) => {
  const { put, savesDir, copies, fs } = await copiesRig(t);
  put('Moon v1', 'RPG%20File1.json', 'сейв');
  fs.mkdirSync(path.join(savesDir, '.marks', 'Moon v2'), { recursive: true });
  fs.writeFileSync(path.join(savesDir, '.marks', 'Moon v2', 'm.json'), 'момент');
  assert.strictEqual((await copies.merge('Moon v2', 'Moon v1')).saves, 'both');
  assert.strictEqual(fs.readFileSync(path.join(savesDir, 'Moon v1', 'RPG%20File1.json'), 'utf8'), 'сейв');
  assert.ok(!fs.existsSync(path.join(savesDir, 'Moon v2', 'RPG%20File1.json')));
});

test('склейка: сбой на любом шаге оставляет обе копии и сейвы как были', async (t) => {
  const { createCopies } = require('../src/services/copies.js');
  const { lib, root, row, put, savesDir, trash, copies, state, fs } = await copiesRig(t);
  await lib.get().run(`UPDATE games SET playtime = 100 WHERE id = 'Moon v2'`);
  await lib.get().run(`UPDATE games SET playtime = 50, notes = 'заметка' WHERE id = 'Moon v1'`);
  put('Moon v1', 'RPG%20File1.json', 'мой сейв');
  fs.mkdirSync(path.join(savesDir, '.history', 'Moon v1'), { recursive: true });
  fs.writeFileSync(path.join(savesDir, '.history', 'Moon v1', 'h.json'), 'история');
  const before = state();
  const same = async (what) => {
    assert.deepStrictEqual(state(), before, what);
    assert.deepStrictEqual([(await row('Moon v2')).playtime, (await row('Moon v2')).notes, (await row('Moon v1')).playtime], [100, '', 50], what);
    assert.strictEqual(fs.readFileSync(path.join(savesDir, 'Moon v1', 'RPG%20File1.json'), 'utf8'), 'мой сейв', what);
    assert.strictEqual(fs.readFileSync(path.join(savesDir, '.history', 'Moon v1', 'h.json'), 'utf8'), 'история', what);
    assert.deepStrictEqual(await trash.list(), [], `${what}: в корзине пусто`);
  };

  // База отказала на записи: папка уже в корзине — она возвращается
  const failing = new Proxy(lib.get(), { get: (db, name) => (name === 'run'
    ? (sql, ...rest) => (/^UPDATE games SET playtime/.test(sql) ? Promise.reject(new Error('диск полон')) : db.run(sql, ...rest))
    : typeof db[name] === 'function' ? db[name].bind(db) : db[name]) });
  await assert.rejects(createCopies({ db: () => failing, trash, savesDir, gamesDir: root }).merge('Moon v2', 'Moon v1'), /диск полон/);
  await same('сбой записи');

  // Сейвы переехали, а следующая папка — нет: первая едет обратно. Вместо папки .history у оставшейся — файл
  fs.mkdirSync(path.join(savesDir, '.history'), { recursive: true });
  fs.writeFileSync(path.join(savesDir, '.history', 'Moon v2'), 'мешает');
  await assert.rejects(copies.merge('Moon v2', 'Moon v1'));
  fs.rmSync(path.join(savesDir, '.history', 'Moon v2'));
  await same('сбой переезда сейвов');

  // Папка не уехала в корзину: запись корзины не остаётся. Первый же шаг, ничего другого не менялось
  t.mock.method(trash, 'trashGame', async () => { throw new Error('нет места'); });
  await assert.rejects(copies.merge('Moon v2', 'Moon v1'), /нет места/);
  await same('сбой корзины');
});

test('склейка: сбой на COMMIT возвращает и папки людей, и их строки; копия из корзины на месте', async (t) => {
  const { createCopies } = require('../src/services/copies.js');
  const { lib, root, row, savesDir, trash, fs } = await copiesRig(t);
  const uid = 'u0123456789abcdef';
  const mine = path.join(savesDir, '.people', uid);
  // У человека сейв и «момент» на удаляемой копии, у оставшейся — ничего: при склейке они переезжают
  fs.mkdirSync(path.join(mine, 'Moon v1'), { recursive: true });
  fs.writeFileSync(path.join(mine, 'Moon v1', 'RPG%20File1.json'), 'сейв человека');
  fs.mkdirSync(path.join(mine, '.marks', 'Moon v1'), { recursive: true });
  fs.writeFileSync(path.join(mine, '.marks', 'Moon v1', 'm.json'), 'момент человека');
  await lib.get().run("INSERT INTO user_games (user_id, game_id, playtime, notes, at) VALUES (?, 'Moon v1', 700, 'заметка человека', 1)", [uid]);
  const filesBefore = fs.readdirSync(mine, { recursive: true }).sort();
  const rows = () => lib.get().all('SELECT game_id, playtime, notes FROM user_games WHERE user_id = ? ORDER BY game_id', [uid]);
  const rowsBefore = await rows();

  // Всё прошло, кроме самого COMMIT (диск отказал в последний миг): ROLLBACK настоящий
  const failing = new Proxy(lib.get(), { get: (db, name) => (name === 'exec'
    ? (sql) => (sql === 'COMMIT' ? Promise.reject(new Error('commit не удался')) : db.exec(sql))
    : typeof db[name] === 'function' ? db[name].bind(db) : db[name]) });
  await assert.rejects(createCopies({ db: () => failing, trash, savesDir, gamesDir: root }).merge('Moon v2', 'Moon v1'), /commit не удался/);

  assert.deepStrictEqual(fs.readdirSync(mine, { recursive: true }).sort(), filesBefore, 'папки человека вернулись, где были');
  assert.strictEqual(fs.readFileSync(path.join(mine, 'Moon v1', 'RPG%20File1.json'), 'utf8'), 'сейв человека');
  assert.ok(!fs.existsSync(path.join(mine, 'Moon v2')) && !fs.existsSync(path.join(mine, '.marks', 'Moon v2')), 'у оставшейся ничего не осталось');
  assert.deepStrictEqual(await rows(), rowsBefore, 'строки человека откатились: ни переноса к Moon v2, ни потери у Moon v1');
  assert.deepStrictEqual(await trash.list(), [], 'копия вернулась из корзины');
  assert.ok(fs.existsSync(path.join(root, 'Moon v1')) && fs.existsSync(path.join(root, 'Moon v2')));
  assert.strictEqual((await row('Moon v1')).id, 'Moon v1');

  // Без сбоя то же самое — переезжает: проверка выше не прошла бы впустую
  await createCopies({ db: () => lib.get(), trash, savesDir, gamesDir: root }).merge('Moon v2', 'Moon v1');
  assert.strictEqual(fs.readFileSync(path.join(mine, 'Moon v2', 'RPG%20File1.json'), 'utf8'), 'сейв человека');
  assert.deepStrictEqual((await rows()).map((r) => [r.game_id, r.playtime]), [['Moon v1', 0], ['Moon v2', 700]], 'время ушло к оставшейся, у удалённой обнулено');
});

test('склейка: копию вернули из корзины — время не считается второй раз, переехавшие сейвы при оставшейся', async (t) => {
  const { lib, root, row, trash, copies, put, savesDir, fs } = await copiesRig(t);
  await lib.get().run("UPDATE games SET playtime = 100 WHERE id = 'Moon v1'");
  await lib.get().run("UPDATE games SET playtime = 50 WHERE id = 'Moon v2'");
  put('Moon v1', 'run.json');
  const { trashKey } = await copies.merge('Moon v2', 'Moon v1');
  assert.strictEqual((await trash.list()).find((e) => e.key === trashKey).playtime, 0, 'корзина показывает то, что вернётся');
  await trash.restore(trashKey);
  assert.deepStrictEqual([(await row('Moon v1')).playtime, (await row('Moon v2')).playtime], [0, 150]);
  assert.ok(fs.existsSync(path.join(root, 'Moon v1')));
  assert.ok(fs.existsSync(path.join(savesDir, 'Moon v2', 'run.json')));
});

test('корзина: игру удалили, а она вернулась карточкой из копии — файлы встают к карточке, а не отказом', async (t) => {
  const { lib, root, row, trash, folder, fs } = await libraryRig(t);
  folder('Moon', 'Moon Flower');
  await lib.syncDatabase();
  await lib.get().run("UPDATE games SET cover = 'Moon/cover.png', playtime = 100 WHERE id = 'Moon'");
  const { key } = await trash.trashGame('Moon');
  // Так её оставляет восстановление копии (routes/backup.js): строка из копии, папки нет, обложка из папки обнулена
  await lib.get().run("INSERT INTO games (id, title, cover, playtime, notes, shelved_at) VALUES ('Moon', 'Moon Flower', NULL, 80, 'из копии', 5)");
  await trash.restore(key);
  const back = await row('Moon');
  assert.deepStrictEqual([back.shelved_at, back.cover, back.playtime, back.notes], [0, 'Moon/cover.png', 80, 'из копии']);
  assert.ok(fs.existsSync(path.join(root, 'Moon', 'data', 'System.json')));
  assert.deepStrictEqual(await trash.list(), []);

  // Под этим именем обычная игра — отказ, как раньше: её файлы не трогаем
  folder('Star', 'Star');
  await lib.syncDatabase();
  const star = await trash.trashGame('Star');
  folder('Star', 'Star Again');
  await lib.syncDatabase();
  await assert.rejects(trash.restore(star.key), (e) => e.status === 409);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, 'Star', 'data', 'System.json'), 'utf8')).gameTitle, 'Star Again');
});

test('корзина: игра с полки не удалилась из базы после переезда файлов — файлы всё равно можно вернуть', async (t) => {
  const { createTrash } = require('../src/services/trash.js');
  const { lib, root, row, trash, folder, fs } = await libraryRig(t);
  folder('Moon', 'Moon Flower');
  await lib.syncDatabase();
  await trash.shelveGame('Moon');
  const real = lib.get();
  const failing = new Proxy(real, { get: (o, k) => (k === 'run'
    ? (sql, ...rest) => (/^DELETE/.test(sql) ? Promise.reject(new Error('база занята')) : o.run(sql, ...rest))
    : (typeof o[k] === 'function' ? o[k].bind(o) : o[k])) });
  const broken = createTrash({ db: () => failing, trashDir: path.join(root, '_trash'), gamesDir: root });
  await assert.rejects(broken.trashGame('Moon'), /база занята/);
  assert.ok((await row('Moon')).shelved_at > 0);
  const [entry] = await trash.list();
  await trash.restore(entry.key);
  assert.strictEqual((await row('Moon')).shelved_at, 0);
  assert.ok(fs.existsSync(path.join(root, 'Moon', 'data', 'System.json')));
});

test('корзина: папка не переехала — запись не остаётся, игра на месте', async (t) => {
  const { lib, root, row, trash, folder, fs } = await libraryRig(t);
  folder('Moon', 'Moon Flower');
  await lib.syncDatabase();
  fs.renameSync(path.join(root, 'Moon'), path.join(root, 'Moon.away'));
  t.after(() => fs.rmSync(path.join(root, 'Moon.away'), { recursive: true, force: true }));
  await assert.rejects(trash.trashGame('Moon'));
  assert.ok(await row('Moon'), 'строка на месте');
  assert.deepStrictEqual(await trash.list(), []);
});

test('склейка: чужую игру и копию без файлов вместо копии с файлами не склеить; копия на полке уходит вместе с картой', async (t) => {
  const { lib, root, folder, trash, row, copies, state } = await copiesRig(t);
  folder('Other', 'Other Game');
  await lib.syncDatabase();
  const before = state();
  await assert.rejects(copies.merge('Moon v2', 'Other'), (e) => e.reason === 'merge-not-same');
  await assert.rejects(copies.merge('Moon v2', 'Moon v2'), (e) => e.status === 400);
  await assert.rejects(copies.merge('Moon v2', 'Nope'), (e) => e.status === 404);
  assert.deepStrictEqual(state(), before);

  await trash.shelveGame('Moon v1');
  const info = await copies.plan('Moon v1', 'Moon v2');
  assert.strictEqual(info.plans['Moon v1'], null);
  assert.ok(info.plans['Moon v2']);
  await assert.rejects(copies.merge('Moon v1', 'Moon v2'), (e) => e.reason === 'merge-keep-shelved');
  assert.ok(require('fs').existsSync(path.join(root, 'Moon v2')));
  await copies.merge('Moon v2', 'Moon v1');
  assert.strictEqual(await row('Moon v1'), undefined);
  const [item] = await trash.list();
  assert.deepStrictEqual([item.id, item.shelf], ['Moon v1', false]);
});

test('«Не дубликат»: ответ живёт в базе и после перезапуска', async (t) => {
  const { lib, root, copies } = await copiesRig(t);
  await copies.dismiss('Moon v2', 'Moon v1');
  await copies.dismiss('Moon v1', 'Moon v2');
  assert.deepStrictEqual(await lib.get().all('SELECT a, b FROM not_duplicates'), [{ a: 'Moon v1', b: 'Moon v2' }], 'пара одна, в каком порядке ни нажми');
  await assert.rejects(copies.dismiss('Moon v1', 'Nope'), (e) => e.status === 404);
  const again = new (dbService.constructor)();
  await again.init(root);
  t.after(() => again.get().close());
  assert.deepStrictEqual(await again.get().all('SELECT a, b FROM not_duplicates'), [{ a: 'Moon v1', b: 'Moon v2' }]);
});

test('сценарий «новая папка»: запись и поиск данных; вотчер и загрузка добавляют её разом — найденное не стирается', async (t) => {
  const { lib, root, asked, folder, row } = await libraryRig(t);
  folder('Moon', 'Moon Flower');
  await lib.syncDatabase();
  assert.strictEqual((await row('Moon')).title, 'Moon Flower');
  assert.deepStrictEqual(asked, ['Moon'], 'поиск данных — сразу');
  // Поиск успел найти данные, и тут второй вызов для той же папки (загрузка после вотчера)
  await lib.get().run(`UPDATE games SET tags = '["rpg"]', description = 'found', playtime = 60 WHERE id = 'Moon'`);
  await lib.addGameToDB('Moon', path.join(root, 'Moon'));
  const after = await row('Moon');
  assert.deepStrictEqual([after.tags, after.description, after.playtime], ['["rpg"]', 'found', 60]);
  assert.deepStrictEqual(asked, ['Moon'], 'второй раз не ищем');
});

test('сценарий «удалили через приложение и вернули»: всё на месте; та же папка, загруженная заново, — новая игра', async (t) => {
  const { lib, root, trash, asked, folder, row, fs } = await libraryRig(t);
  folder('Moon', 'Moon Flower');
  await lib.syncDatabase();
  await lib.get().run(`UPDATE games SET rating = 4, playtime = 600 WHERE id = 'Moon'`);
  const { key } = await trash.trashGame('Moon');
  await lib.syncDatabase();
  assert.strictEqual((await trash.list()).length, 1, 'вотчер не кладёт в корзину вторую запись');
  await trash.restore(key);
  const back = await row('Moon');
  assert.deepStrictEqual([back.rating, back.playtime], [4, 600]);

  // Удалили и загрузили ту же игру заново: удалённая остаётся в корзине, новая — с чистого листа
  await trash.trashGame('Moon');
  folder('Moon', 'Moon Flower');
  await lib.syncDatabase();
  const fresh = await row('Moon');
  assert.deepStrictEqual([fresh.rating, fresh.playtime], [0, 0]);
  assert.strictEqual((await trash.list()).filter((i) => !i.vanished).length, 1);
  assert.deepStrictEqual(asked, ['Moon', 'Moon']);
  fs.rmSync(path.join(root, '_trash'), { recursive: true, force: true });
});

test('сценарий «На полку»: файлы — в корзину, карточка со всем остаётся; сверка её не трогает; «Вернуть» — игра снова на месте', async (t) => {
  const { lib, root, trash, folder, row, fs } = await libraryRig(t);
  folder('Moon', 'Moon Flower');
  await lib.syncDatabase();
  await lib.get().run(`UPDATE games SET rating = 5, playtime = 3600, status = 'done' WHERE id = 'Moon'`);

  const T = 1767225600000;
  const { key } = await trash.shelveGame('Moon', T);
  assert.ok(!fs.existsSync(path.join(root, 'Moon')), 'папки в библиотеке нет');
  assert.ok(fs.existsSync(path.join(root, '_trash', key, 'game', 'data', 'System.json')), 'файлы — в корзине');
  const shelved = await row('Moon');
  assert.deepStrictEqual([shelved.shelved_at, shelved.rating, shelved.playtime, shelved.status], [T, 5, 3600, 'done'], 'карточка — со всем, что о ней известно');
  assert.deepStrictEqual([...(await trash.shelves()).entries()], [['Moon', { key, at: T, purgeAt: T + 30 * 864e5 }]]);
  const [item] = await trash.list(T);
  assert.deepStrictEqual([item.id, item.shelf, item.vanished, item.title], ['Moon', true, false, 'Moon Flower']);

  await lib.syncDatabase();
  assert.strictEqual((await row('Moon')).shelved_at, T, 'без папки — не «убрали мимо приложения»: на полке так и надо');
  assert.strictEqual((await trash.list()).length, 1, 'второй записи в корзине нет');

  // Пока файлы на полке, папку с тем же именем заняли — вернуть нельзя, ни одну не трогаем
  fs.mkdirSync(path.join(root, 'Moon'));
  await assert.rejects(trash.restore(key), /уже есть/);
  fs.rmdirSync(path.join(root, 'Moon'));

  await trash.restore(key);
  assert.ok(fs.existsSync(path.join(root, 'Moon', 'data', 'System.json')), 'файлы — на месте');
  const back = await row('Moon');
  assert.deepStrictEqual([back.shelved_at, back.rating, back.playtime], [0, 5, 3600]);
  assert.deepStrictEqual(await trash.list(), []);
});

test('сценарий «На полку»: удалили карточку — файлы уходят с ней одной записью; без файлов карточка вернётся на полку', async (t) => {
  const { lib, root, trash, folder, row, fs } = await libraryRig(t);
  folder('Moon', 'Moon Flower');
  await lib.syncDatabase();
  await lib.get().run(`UPDATE games SET playtime = 600 WHERE id = 'Moon'`);

  // Файлы ещё в корзине: удаление собирает карточку и файлы в одну запись — вернут её, и игра встанет целиком
  await trash.shelveGame('Moon');
  const { key } = await trash.trashGame('Moon');
  assert.strictEqual(await row('Moon'), undefined);
  const items = await trash.list();
  assert.deepStrictEqual(items.map((i) => [i.key, i.shelf]), [[key, false]], 'одна запись, не две');
  assert.ok(fs.existsSync(path.join(root, '_trash', key, 'game', 'data', 'System.json')));
  await trash.restore(key);
  assert.ok(fs.existsSync(path.join(root, 'Moon', 'data', 'System.json')));
  assert.deepStrictEqual([(await row('Moon')).shelved_at, (await row('Moon')).playtime], [0, 600], 'вернулась игрой, не полкой');

  // Файлы с полки стёрли — карточка остаётся; удалили и её — вернётся снова на полку
  const shelf = await trash.shelveGame('Moon', 1767225600000);
  await trash.remove(shelf.key);
  await lib.syncDatabase();
  assert.strictEqual((await row('Moon')).shelved_at, 1767225600000, 'файлов нет — карточка на полке');
  const gone = await trash.trashGame('Moon');
  assert.ok(!fs.existsSync(path.join(root, '_trash', gone.key, 'game')), 'файлов в записи нет');
  await trash.restore(gone.key);
  const card = await row('Moon');
  assert.deepStrictEqual([card.shelved_at, card.playtime], [1767225600000, 600]);
  assert.ok(!fs.existsSync(path.join(root, 'Moon')));
});

test('сценарий «На полку»: вернули новой версией — прежние файлы из корзины становятся прежней версией; запись без папки — уже не полка', async (t) => {
  const { lib, root, trash, folder, row, fs } = await libraryRig(t);
  folder('Moon', 'Moon Flower');
  await lib.syncDatabase();
  const { key } = await trash.shelveGame('Moon');
  const to = path.join(root, '_old', 'Moon', '2026-10-29-10-00-00');
  assert.strictEqual(await trash.shelfToOld('Moon', to), true);
  assert.ok(fs.existsSync(path.join(to, 'data', 'System.json')), 'прежние файлы — в _old');
  assert.ok(!fs.existsSync(path.join(root, '_trash', key)), 'записи «с полки» в корзине нет');
  assert.strictEqual(await trash.shelfToOld('Moon', `${to}-2`), false, 'второй раз — нечего');
  // Новая версия встала (refreshGame снимает полку), потом папку убрали мимо приложения: это «папка пропала», а не полка
  folder('Moon', 'Moon Flower 2');
  await lib.refreshGame('Moon', path.join(root, 'Moon'), { archiveName: 'Moon_v2.zip' });
  assert.strictEqual((await row('Moon')).shelved_at, 0);
  fs.renameSync(path.join(root, 'Moon'), path.join(root, '_old', 'Moon-away'));
  await lib.syncDatabase();
  assert.strictEqual(await row('Moon'), undefined);
  assert.deepStrictEqual((await trash.list()).map((i) => [i.id, i.vanished, i.shelf]), [['Moon', true, false]]);

  // Файлы вернули, а запись стереть не успели (перезапуск): без папки game она уже не полка — ни в списке, ни для сверки
  folder('Sun', 'Sun');
  await lib.syncDatabase();
  const sun = await trash.shelveGame('Sun');
  fs.renameSync(path.join(root, '_trash', sun.key, 'game'), path.join(root, 'Sun'));
  assert.strictEqual((await trash.shelves()).has('Sun'), false);
  assert.ok(!(await trash.list()).some((i) => i.id === 'Sun'));
  await lib.syncDatabase();
  assert.strictEqual((await row('Sun')).shelved_at, 0, 'папка на месте — игра');
});

test('сценарий «На полку»: перезапуск между переездом папки и пометкой; папку положили назад руками', async (t) => {
  const { lib, root, trash, folder, row, fs } = await libraryRig(t);
  folder('Moon', 'Moon Flower');
  await lib.syncDatabase();
  // Папка уже в корзине, а пометку записать не успели
  const key = '1767225600000-Moon';
  fs.mkdirSync(path.join(root, '_trash', key), { recursive: true });
  fs.writeFileSync(path.join(root, '_trash', key, 'entry.json'), JSON.stringify({ kind: 'shelf', id: 'Moon', deletedAt: 1767225600000, title: 'Moon Flower' }));
  fs.renameSync(path.join(root, 'Moon'), path.join(root, '_trash', key, 'game'));
  await lib.syncDatabase();
  assert.strictEqual((await row('Moon')).shelved_at, 1767225600000, 'на полке, а не «папку убрали» — запись не ушла в корзину');
  assert.deepStrictEqual((await trash.list()).map((i) => i.shelf), [true]);

  // Папку вернули мимо приложения — игра снова на месте
  fs.renameSync(path.join(root, '_trash', key, 'game'), path.join(root, 'Moon'));
  await lib.syncDatabase();
  assert.strictEqual((await row('Moon')).shelved_at, 0);
});

test('сценарий «папку вернули мимо приложения»: карточка из копии без обложки становится игрой и получает обложку из файлов', async (t) => {
  const { lib, root, folder, row, fs } = await libraryRig(t);
  await lib.get().run("INSERT INTO games (id, title, cover, playtime, shelved_at) VALUES ('Moved', 'Moved', NULL, 600, 5)");
  await lib.syncDatabase();
  assert.strictEqual((await row('Moved')).shelved_at, 5, 'пока папки нет — на полке');

  folder('Moved', 'Moved');
  fs.writeFileSync(path.join(root, 'Moved', 'cover.png'), 'png');
  await lib.syncDatabase();
  const back = await row('Moved');
  assert.deepStrictEqual([back.shelved_at, back.cover, back.playtime], [0, 'Moved/cover.png', 600]);
});

test('загрузка: архивы распаковываются строго по одному; ждущий очереди виден и его можно отменить', async (t) => {
  const rig = await uploadRig(t);
  let release;
  const gate = new Promise((r) => { release = r; });
  const order = [];
  rig.extract = async (out, password, archive) => {
    const name = path.basename(archive);
    order.push(`start ${name}`);
    if (order.length === 1) await gate;
    await fsp.mkdir(path.join(out, 'Game', 'www'), { recursive: true });
    await fsp.writeFile(path.join(out, 'Game', 'www', 'index.html'), 'game');
    order.push(`end ${name}`);
  };
  const send = async (name, fingerprint) => {
    const file = Buffer.from(`${name}-bytes`);
    const { body } = await rig.start({ name, size: file.length, fingerprint });
    await rig.chunk(body.id, 0, file);
    return body.id;
  };
  const a = await send('First.zip', 'a1');
  await rig.until(() => order.length === 1, 'первая распаковка началась');
  const b = await send('Second.zip', 'b2');
  const c = await send('Third.zip', 'c3');
  assert.deepStrictEqual([(await rig.status(b)).step, (await rig.status(c)).step], ['queued', 'queued'], 'ждут своей очереди');
  assert.ok((await rig.call('GET', '/list')).body.find((x) => x.id === b).queued);
  // Идущую не отменить, ждущую — можно
  assert.strictEqual((await rig.call('POST', `/cancel?id=${a}`)).status, 409);
  assert.strictEqual((await rig.call('POST', `/cancel?id=${c}`)).status, 200);
  assert.strictEqual(order.length, 1, 'вторая не начинается, пока идёт первая');
  release();
  await rig.svc.jobs.get(b);
  await rig.until(() => !rig.svc.jobs.size, 'очередь пуста');
  assert.deepStrictEqual(order, [`start ${a}.archive`, `end ${a}.archive`, `start ${b}.archive`, `end ${b}.archive`], 'по одной, по порядку; отменённая не распаковывалась');
  assert.deepStrictEqual([(await rig.status(a)).state, (await rig.status(b)).state], ['done', 'done']);
  assert.strictEqual((await rig.call('GET', `/status?id=${c}`)).status, 404);
  assert.strictEqual(rig.added.length, 2);
  assert.ok(!rig.svc.queued(a) && !rig.svc.queued(b), 'законченные — не «ждут очереди»: их не отменить как ждущие');
  assert.strictEqual((await rig.call('POST', `/cancel?id=${b}`)).status, 200, 'готовую — только убрать из списка');

  // Отменённую в очереди загрузили снова — распакуется как новая, старое задание не мешает
  const again = await send('Third.zip', 'c3');
  assert.strictEqual(again, c);
  await rig.svc.jobs.get(c);
  assert.strictEqual((await rig.status(c)).state, 'done');
  assert.strictEqual(rig.added.length, 3);
});

test('«Место»: что сколько занимает и что можно убрать — прежние версии своими байтами, корзина со сроком, кандидаты с причиной', async (t) => {
  const fs = require('fs');
  const { open } = require('sqlite');
  const sqlite3 = require('sqlite3');
  const { SpaceService } = require('../src/services/space.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'space-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const db = await open({ filename: ':memory:', driver: sqlite3.Database });
  await db.exec('CREATE TABLE not_duplicates (a TEXT, b TEXT, PRIMARY KEY (a, b))');
  t.after(() => db.close());
  await db.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT, link TEXT DEFAULT '', size INTEGER DEFAULT 0, status TEXT DEFAULT '',
    playtime INTEGER DEFAULT 0, lastPlayed INTEGER DEFAULT 0, addedAt INTEGER DEFAULT 0, ready INTEGER DEFAULT 1, meta_locked TEXT DEFAULT '[]')`);
  const now = Date.UTC(2026, 9, 8);
  const day = 864e5;
  const add = (id, title, size, more = {}) => db.run('INSERT INTO games (id, title, size, status, playtime, lastPlayed, addedAt) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, title, size, more.status || '', more.playtime || 0, more.lastPlayed || 0, more.addedAt ?? now - 90 * day]);
  await add('Done_Game', 'Done Game', 3000, { status: 'done', playtime: 3600, lastPlayed: now - day });
  await add('Dropped_Game', 'Dropped Game', 2000, { status: 'dropped', playtime: 60, lastPlayed: now - 5 * day });
  await add('Never_Old', 'Never Old', 5000);
  await add('Never_Fresh', 'Never Fresh', 4000, { addedAt: now - 2 * day });
  await add('Wish_Game', 'Wish Game', 1000, { status: 'wish' });
  await add('Unsized', 'Unsized', 0, { playtime: 10, lastPlayed: now });
  await add('Moon_v1', 'Moon Flower', 700, { playtime: 10, lastPlayed: now });
  await add('Moon_v2', 'Moon Flower', 900);
  // Прежние версии: у Done_Game — свой файл и общий с нынешней (жёсткая ссылка после патча)
  const old = path.join(root, '_old');
  fs.mkdirSync(path.join(old, 'Done_Game', '2026-10-01'), { recursive: true });
  fs.writeFileSync(path.join(old, 'Done_Game', '2026-10-01', 'own.bin'), Buffer.alloc(1500));
  fs.mkdirSync(path.join(root, 'Done_Game'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Done_Game', 'shared.bin'), Buffer.alloc(800));
  fs.linkSync(path.join(root, 'Done_Game', 'shared.bin'), path.join(old, 'Done_Game', '2026-10-01', 'shared.bin'));
  const svc = new SpaceService();
  svc.setDependencies({
    db: { get: () => db }, gamesDir: root, oldDir: old, savesDir: path.join(root, '_saves'),
    trash: { list: async () => [{ key: 'k', id: 'Gone', size: 6000, purgeAt: now + 20 * day }] },
    uploads: { list: async () => [{ id: 'u1', name: 'Half.zip', received: 400, size: 1000, state: 'uploading' }, { id: 'u2', name: 'Busy.zip', received: 1000, size: 1000, state: 'processing' }],
      failed: async () => [['Bad.7z', 1, 250, 0], ['Worse.7z', 3, 50, 0], ['Far.7z', 4, 9000, 1]].map(([name, days, size, far]) => ({ name, at: now - days * day, size, dev: fs.statSync(root).dev + far })) },
    backups: { list: async () => [{ name: 'a', size: 30, here: true }, { name: 'b', size: 20, here: true, second: true }, { name: 'c', size: 999, here: false, second: true }] },
  });
  const r = await svc.report({ now });
  assert.deepStrictEqual(r.suggest.old, [{ id: 'Done_Game', title: 'Done Game', size: 1500, gone: false }], 'общий с игрой файл удаление не освободит — не считаем');
  assert.deepStrictEqual(r.trash, { count: 1, size: 6000, nextPurgeAt: now + 20 * day });
  assert.deepStrictEqual(r.suggest.uploads.map((u) => [u.name, u.size]), [['Half.zip', 400]], 'распаковывающийся архив — не лишний');
  assert.deepStrictEqual(r.suggest.done.map((g) => g.id), ['Done_Game']);
  assert.deepStrictEqual(r.suggest.dropped.map((g) => g.id), ['Dropped_Game']);
  assert.deepStrictEqual(r.suggest.never.map((g) => g.id), ['Never_Old', 'Moon_v2'], 'недавно добавленную и «в планах» не предлагаем');
  assert.ok(r.suggest.never.every((g) => g.addedAt > 0), 'у кандидата есть дата добавления: «Место» пишет, сколько игра лежит без запуска');
  assert.deepStrictEqual(r.suggest.dupes.map((group) => group.map((g) => g.id)), [['Moon_v2', 'Moon_v1']]);
  await db.run("INSERT INTO not_duplicates (a, b) VALUES ('Moon_v1', 'Moon_v2')");
  assert.deepStrictEqual((await svc.report({ now, fresh: true })).suggest.dupes, [], '«Не дубликат» — и здесь не копии');
  await db.run('DELETE FROM not_duplicates');
  assert.deepStrictEqual([r.parts.games, r.parts.old, r.parts.trash, r.parts.uploads, r.unsized], [16600, 1500, 6000, 400, 1]);
  assert.deepStrictEqual([r.parts.failed, r.suggest.failed.map((f) => f.name)], [300, ['Bad.7z', 'Worse.7z', 'Far.7z']], 'непринятые архивы — своей частью диска и списком; с другого диска — только списком');
  assert.deepStrictEqual(Object.keys(r.suggest.failed[0]), ['name', 'at', 'size']);
  assert.deepStrictEqual([r.parts.backups, r.backups], [50, { count: 2, size: 50 }], 'копии во втором месте — не на этом диске');
  assert.strictEqual(r.games[0].id, 'Never_Old', 'все игры — самые большие первыми');
  assert.strictEqual(r.games.find((g) => g.id === 'Done_Game').old, 1500);
  assert.ok(r.disk.total > 0 && r.disk.free > 0);
  // Второй раз — из кэша; fresh — заново
  await db.run("UPDATE games SET status = 'done' WHERE id = 'Never_Old'");
  assert.strictEqual((await svc.report({ now: now + 1000 })).suggest.done.length, 1);
  assert.strictEqual((await svc.report({ now: now + 2000, fresh: true })).suggest.done.length, 2);
});

test('склейка и люди: сейвы друга решаются отдельно — у кого они только у копии, переезжают с личным; у кого у обеих — остаются; сейвы владельца стоят', async (t) => {
  const { lib, put, savesDir, copies, fs } = await copiesRig(t);
  const [A, B, C] = ['a', 'b', 'c'].map((c) => `u${c.repeat(16)}`);
  const base = (uid, ...rest) => path.join(savesDir, '.people', uid, ...rest);
  const friend = (uid, rel, text) => { fs.mkdirSync(path.dirname(base(uid, rel)), { recursive: true }); fs.writeFileSync(base(uid, rel), text); };
  put('Moon v1', 'RPG%20File1.json', 'owner v1');
  put('Moon v2', 'RPG%20File1.json', 'owner v2');
  friend(A, 'Moon v1/RPG%20File1.json', 'a save');
  friend(A, '.marks/Moon v1/m.json', 'a mark');
  friend(B, 'Moon v1/RPG%20File1.json', 'b one');
  friend(B, 'Moon v2/RPG%20File1.json', 'b two');
  friend(C, 'Moon v2/RPG%20File1.json', 'c two');
  const row = (uid, game, playtime, progress) => lib.get().run('INSERT INTO user_games (user_id, game_id, playtime, progress, at) VALUES (?, ?, ?, ?, 1)', [uid, game, playtime, progress]);
  await row(A, 'Moon v1', 100, '{"a":1}');
  await row(B, 'Moon v1', 40, '{"b":1}');

  // Показ плана — по владельцу: сейвы друзей в него не входят
  assert.strictEqual((await copies.plan('Moon v1', 'Moon v2')).plans['Moon v2'].saves, 'both');
  const res = await copies.merge('Moon v2', 'Moon v1');
  assert.strictEqual(res.saves, 'both');

  assert.strictEqual(fs.readFileSync(path.join(savesDir, 'Moon v1', 'RPG%20File1.json'), 'utf8'), 'owner v1', 'сейвы владельца остались');
  assert.strictEqual(fs.readFileSync(path.join(savesDir, 'Moon v2', 'RPG%20File1.json'), 'utf8'), 'owner v2');
  assert.strictEqual(fs.readFileSync(base(A, 'Moon v2/RPG%20File1.json'), 'utf8'), 'a save', 'у A сейвы были только у копии — переехали');
  assert.strictEqual(fs.readFileSync(base(A, '.marks/Moon v2/m.json'), 'utf8'), 'a mark');
  assert.ok(!fs.existsSync(base(A, 'Moon v1')) && !fs.existsSync(base(A, '.marks/Moon v1')));
  assert.strictEqual(fs.readFileSync(base(B, 'Moon v1/RPG%20File1.json'), 'utf8'), 'b one', 'у B сейвы у обеих — остались');
  assert.strictEqual(fs.readFileSync(base(B, 'Moon v2/RPG%20File1.json'), 'utf8'), 'b two');
  assert.strictEqual(fs.readFileSync(base(C, 'Moon v2/RPG%20File1.json'), 'utf8'), 'c two');
  const mine = async (uid, game) => ({ ...await lib.get().get('SELECT playtime, progress FROM user_games WHERE user_id = ? AND game_id = ?', [uid, game]) });
  assert.deepStrictEqual([await mine(A, 'Moon v2'), await mine(A, 'Moon v1')], [{ playtime: 100, progress: '{"a":1}' }, { playtime: 0, progress: '{"a":1}' }]);
  assert.deepStrictEqual([await mine(B, 'Moon v2'), await mine(B, 'Moon v1')], [{ playtime: 40, progress: '' }, { playtime: 0, progress: '{"b":1}' }], 'время B у оставшейся, progress остался при сейвах');
});

test('telegram: отмеченные картинки галереи людей двигают отпечаток копии, пустая таблица — нет', async (t) => {
  const { tg, db } = await telegramRig(t);
  await db.run("INSERT INTO games (id, title, playtime) VALUES ('G', 'G', 10)");
  const before = await tg.changeMark();
  await db.exec('CREATE TABLE user_gallery_favorites (user_id TEXT, game_id TEXT, file TEXT, at INTEGER, PRIMARY KEY (user_id, game_id, file))');
  assert.strictEqual(await tg.changeMark(), before, 'таблица пуста — отпечаток прежний');
  await db.run("INSERT INTO user_gallery_favorites VALUES ('u0123456789abcdef', 'G', 'a.png', 1)");
  const marked = await tg.changeMark();
  assert.notStrictEqual(marked, before, 'отметка человека — повод для копии');
  await db.run('DELETE FROM user_gallery_favorites');
  assert.strictEqual(await tg.changeMark(), before);
});

test('telegram: выбор «Внешности» двигает отпечаток копии: сменился один только вид — копия уходит; пустая таблица — нет', async (t) => {
  const { tg, db } = await telegramRig(t);
  await db.exec("CREATE TABLE IF NOT EXISTS gallery_looks (user_id TEXT NOT NULL, game_id TEXT NOT NULL, setting TEXT NOT NULL, value TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id, setting))");
  const marks = [await tg.changeMark()];
  await db.run("INSERT INTO gallery_looks VALUES ('owner', 'G', 'v5', '1', 1)");
  marks.push(await tg.changeMark());
  await db.run("UPDATE gallery_looks SET value = '2' WHERE setting = 'v5'");
  marks.push(await tg.changeMark());
  assert.strictEqual(new Set(marks).size, 3);
  await db.run('DELETE FROM gallery_looks');
  assert.strictEqual(await tg.changeMark(), marks[0]);
});

test('склейка: картинки людей (.avatar.jpg) в _saves не мешают — файлы на месте, сейвы человека переезжают', async (t) => {
  const { put, savesDir, copies, fs } = await copiesRig(t);
  const uid = 'u0123456789abcdef';
  put('Moon v1', 'RPG%20File1.json', 'сейв владельца');
  fs.writeFileSync(path.join(savesDir, '.avatar.jpg'), 'owner avatar');
  fs.mkdirSync(path.join(savesDir, '.people', uid, 'Moon v1'), { recursive: true });
  fs.writeFileSync(path.join(savesDir, '.people', uid, '.avatar.jpg'), 'his avatar');
  fs.writeFileSync(path.join(savesDir, '.people', uid, 'Moon v1', 'RPG%20File1.json'), 'его сейв');
  await copies.plan('Moon v1', 'Moon v2');
  await copies.merge('Moon v2', 'Moon v1');
  assert.strictEqual(fs.readFileSync(path.join(savesDir, '.avatar.jpg'), 'utf8'), 'owner avatar');
  assert.strictEqual(fs.readFileSync(path.join(savesDir, '.people', uid, '.avatar.jpg'), 'utf8'), 'his avatar');
  assert.strictEqual(fs.readFileSync(path.join(savesDir, 'Moon v2', 'RPG%20File1.json'), 'utf8'), 'сейв владельца');
  assert.strictEqual(fs.readFileSync(path.join(savesDir, '.people', uid, 'Moon v2', 'RPG%20File1.json'), 'utf8'), 'его сейв');
});

// Доступ при склейке копий, возврате из корзины и окончательном удалении
async function grant(lib, uid, ...games) {
  for (const g of games) await lib.get().run('INSERT OR IGNORE INTO user_game_access (user_id, game_id, at) VALUES (?, ?, 1)', [uid, g]);
}
const accessOf = async (lib, uid) => (await lib.get().all('SELECT game_id FROM user_game_access WHERE user_id = ? ORDER BY game_id', [uid])).map((r) => r.game_id);

test('склейка и доступ: кому открыта уходящая копия, тому открывается и оставшаяся; строка уходящей остаётся; кому не открыто ни одной — не открывается', async (t) => {
  const { lib, trash, copies } = await copiesRig(t);
  await grant(lib, 'uonly1', 'Moon v1');
  await grant(lib, 'uonly2', 'Moon v2');
  await grant(lib, 'uboth', 'Moon v1', 'Moon v2');
  await grant(lib, 'uother', 'Else');
  const res = await copies.merge('Moon v2', 'Moon v1');
  assert.deepStrictEqual(await accessOf(lib, 'uonly1'), ['Moon v1', 'Moon v2'], 'копию отдали — игра осталась доступной');
  assert.deepStrictEqual(await accessOf(lib, 'uonly2'), ['Moon v2']);
  assert.deepStrictEqual(await accessOf(lib, 'uboth'), ['Moon v1', 'Moon v2']);
  assert.deepStrictEqual(await accessOf(lib, 'uother'), ['Else'], 'у кого нет ни одной из копий, ничего не появилось');
  await trash.restore(res.trashKey);
  assert.deepStrictEqual(await accessOf(lib, 'uonly1'), ['Moon v1', 'Moon v2'], 'копию вернули из корзины — доступ при ней');
});

test('склейка и доступ: сбой на COMMIT откатывает и доступ; перенос на место игры с полки (movePeople) несёт его так же', async (t) => {
  const { createCopies } = require('../src/services/copies.js');
  const { lib, root, savesDir, trash, copies } = await copiesRig(t);
  await grant(lib, 'uonly1', 'Moon v1');
  const failing = new Proxy(lib.get(), { get: (db, name) => (name === 'exec'
    ? (sql) => (sql === 'COMMIT' ? Promise.reject(new Error('commit не удался')) : db.exec(sql))
    : typeof db[name] === 'function' ? db[name].bind(db) : db[name]) });
  await assert.rejects(createCopies({ db: () => failing, trash, savesDir, gamesDir: root }).merge('Moon v2', 'Moon v1'), /commit не удался/);
  assert.deepStrictEqual(await accessOf(lib, 'uonly1'), ['Moon v1'], 'откат: у оставшейся доступа не появилось');
  await copies.movePeople('Moon v1', 'Moon v2');
  assert.deepStrictEqual(await accessOf(lib, 'uonly1'), ['Moon v1', 'Moon v2'], 'игра встала на место карточки с полки — доступ к карточке тот же');
});

test('корзина и доступ: возврат под тем же именем возвращает доступ; окончательное стирание — убирает, и новая игра с тем же именем не открывается сама', async (t) => {
  const { lib, trash, folder, row } = await libraryRig(t);
  folder('Moon v1', 'Moon');
  folder('Moon v2', 'Moon');
  await lib.syncDatabase();
  await grant(lib, 'ulena', 'Moon v1', 'Moon v2');

  const first = await trash.trashGame('Moon v1');
  assert.deepStrictEqual(await accessOf(lib, 'ulena'), ['Moon v1', 'Moon v2'], 'игру удалили — доступ не стёрт');
  await trash.restore(first.key);
  assert.ok(await row('Moon v1'));
  assert.deepStrictEqual(await accessOf(lib, 'ulena'), ['Moon v1', 'Moon v2'], 'вернули — доступ при ней');

  // С полки карточка остаётся в библиотеке: доступ не стирается, даже когда файлы из корзины ушли насовсем
  const shelf = await trash.shelveGame('Moon v2');
  await trash.remove(shelf.key);
  assert.deepStrictEqual(await accessOf(lib, 'ulena'), ['Moon v1', 'Moon v2'], 'карточка на месте — доступ тоже');

  // Удалена и стёрта насовсем: срок вышел
  const gone = await trash.trashGame('Moon v1', Date.now() - 40 * 86400e3);
  const again = await trash.trashGame('Moon v2', Date.now());
  assert.ok(again);
  assert.strictEqual(await trash.purge(), 1, 'стёрта только просроченная');
  assert.deepStrictEqual(await accessOf(lib, 'ulena'), ['Moon v2'], 'у стёртой доступа не осталось, у лежащей в корзине — остался');
  assert.strictEqual((await trash.list()).some((e) => e.key === gone.key), false);

  // Новая игра с тем же именем папки: без выдачи она никому не открыта
  folder('Moon v1', 'Another Moon');
  await lib.syncDatabase();
  assert.ok(await row('Moon v1'));
  assert.deepStrictEqual(await accessOf(lib, 'ulena'), ['Moon v2'], 'Moon v1 заново появилась, доступа к ней нет');
  // «Стереть насовсем» кнопкой — то же самое
  await trash.remove(again.key);
  assert.deepStrictEqual(await accessOf(lib, 'ulena'), [], 'Moon v2 стёрта вручную');
});

test('telegram: отпечаток копии двигают ограниченные люди и их список; без них и без записей доступа — прежний до байта', async (t) => {
  const crypto = require('crypto');
  const { tg, db } = await telegramRig(t);
  await db.run("INSERT INTO games (id, title, playtime) VALUES ('G', 'G', 10)");
  const old = async () => {
    const h = crypto.createHash('sha1');
    h.update(JSON.stringify(await db.all('SELECT id, title, status, rating, link, my_version, meta_locked, lastPlayed, playtime FROM games ORDER BY id')));
    h.update(JSON.stringify(await db.all('SELECT key FROM wishlist ORDER BY key')));
    return h.digest('hex');
  };
  assert.strictEqual(await tg.changeMark(), await old(), 'таблиц доступа нет вовсе');
  await db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, games_limited INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE user_game_access (user_id TEXT NOT NULL, game_id TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id))`);
  await db.run("INSERT INTO users (id) VALUES ('u1')");
  assert.strictEqual(await tg.changeMark(), await old(), 'таблицы есть, человек со всеми играми — отпечаток тот же');
  const marks = [await tg.changeMark()];
  await db.run("UPDATE users SET games_limited = 1 WHERE id = 'u1'");
  marks.push(await tg.changeMark());
  await db.run("INSERT INTO user_game_access VALUES ('u1', 'G', 1)");
  marks.push(await tg.changeMark());
  await db.run("DELETE FROM user_game_access WHERE user_id = 'u1'");
  marks.push(await tg.changeMark());
  assert.strictEqual(new Set(marks.slice(0, 3)).size, 3, 'ограничили, открыли игру — каждый раз новая копия');
  assert.strictEqual(marks[3], marks[1], 'игру закрыли — человек ограничен без игр, как сразу после ограничения');
  await db.run("UPDATE users SET games_limited = 0 WHERE id = 'u1'");
  assert.strictEqual(await tg.changeMark(), await old(), 'снова все игры — отпечаток прежний');
});

// --- Запросы игр: свои загрузки человека (routes/uploads.js) и его чат с ботом (services/telegram.js) ---
test('загрузки человека: только свои, цели, режима и «всё равно» нет; номер владельца прежний; новая игра ему открывается', async (t) => {
  const { UploadService } = require('../src/services/uploads.js');
  const crypto = require('crypto');
  const rig = await uploadRig(t);
  const granted = [];
  rig.svc.grant = async (user, game) => { granted.push([user, game]); };
  const names = new Map();
  const add = rig.svc.addGameToDB;
  rig.svc.addGameToDB = async (folder, dest, opts) => { names.set(folder, opts.name); return add.call(rig.svc, folder, dest, opts); };
  const data = Buffer.from('archive');
  const file = { name: 'mine.zip', size: data.length, fingerprint: 'abc' };

  // Номер загрузки владельца не изменился: тот же хэш, что и до людей
  const ownerId = crypto.createHash('sha256').update(`mine.zip\n${data.length}\nabc`).digest('hex').slice(0, 32);
  const owned = await rig.start(file);
  assert.strictEqual(owned.body.id, ownerId);

  const A = { id: 'uaaa', isOwner: false };
  const B = { id: 'ubbb', isOwner: false };
  rig.person = A;
  const mine = await rig.start({ ...file, target: 'SomeGame', mode: 'patch', force: true });
  assert.strictEqual(mine.status, 200, 'цель и режим отброшены: такой игры нет, а отказа не было');
  const id = mine.body.id;
  assert.strictEqual(id, UploadService.idFor(file.name, file.size, file.fingerprint, '', '', A.id));
  assert.notStrictEqual(id, ownerId);
  const meta = JSON.parse(await fsp.readFile(path.join(rig.dir, `${id}.json`), 'utf8'));
  assert.deepStrictEqual([meta.by, meta.target, meta.mode, meta.force], [A.id, undefined, undefined, undefined]);
  await rig.chunk(id, 0, data.subarray(0, 2));
  assert.deepStrictEqual((await rig.call('GET', '/list')).body.map((x) => x.id), [id]);

  rig.person = B;
  const other = await rig.start(file);
  assert.notStrictEqual(other.body.id, id, 'у двоих с одним файлом загрузки разные');
  assert.deepStrictEqual((await rig.call('GET', '/list')).body, [], 'чужая не видна');
  for (const [method, url, json] of [['GET', `/status?id=${id}`], ['POST', `/cancel?id=${id}`], ['POST', `/retry?id=${id}`], ['POST', `/password?id=${id}`, { password: 'x' }], ['GET', `/status?id=${'0'.repeat(32)}`]]) {
    const res = await rig.call(method, url, json ? { json } : {});
    assert.deepStrictEqual([res.status, res.body.reason], [404, 'upload-gone'], url);
  }
  const foreign = await rig.chunk(id, 2, data.subarray(2));
  assert.deepStrictEqual([foreign.status, foreign.body.reason], [404, 'upload-gone']);
  assert.strictEqual((await rig.call('GET', '/status?id=../../etc')).status, 400);
  rig.person = undefined;
  assert.ok((await rig.call('GET', '/list')).body.some((x) => x.id === id), 'владелец видит всё');
  assert.strictEqual((await rig.call('GET', `/status?id=${id}`)).status, 200);

  // Места нет: «всё равно» не предлагается
  rig.person = A;
  rig.free = 0;
  const full = await rig.start({ name: 'big.zip', size: 5000, fingerprint: 'zzz', force: true });
  assert.deepStrictEqual([full.status, full.body.reason, full.body.hard], [507, 'space', true]);
  rig.free = 1e15;

  // Имя занято: человеку об этом не говорим. Игра открыта ему и при обычном конце, и после перезапуска
  await fsp.mkdir(path.join(rig.gamesDir, 'mine'));
  assert.strictEqual((await rig.chunk(id, 2, data.subarray(2))).status, 200);
  await rig.until(async () => (await rig.status(id)).state === 'done', 'распаковка');
  const done = await rig.status(id);
  assert.strictEqual(done.copy, false);
  assert.match(done.folder, /^mine_[0-9a-f]{6}$/, 'хвост случайный: «mine_1» выдал бы занятое имя');
  assert.strictEqual((await rig.call('GET', '/list')).body.find((x) => x.id === id)?.folder ?? done.folder, done.folder);
  assert.deepStrictEqual(granted, [[A.id, done.folder]]);
  const again = JSON.parse(await fsp.readFile(path.join(rig.dir, `${id}.json`), 'utf8'));
  await rig.svc.writeMeta({ ...again, state: 'processing' });
  await rig.svc.finalize(id);
  assert.deepStrictEqual(granted, [[A.id, done.folder], [A.id, done.folder]], 'путь после перезапуска');
  assert.strictEqual(names.get(done.folder), 'mine', 'в название случайный хвост не идёт');

  // Загрузка владельца ничего никому не выдаёт
  rig.person = undefined;
  await rig.chunk(ownerId, 0, data);
  await rig.until(async () => (await rig.status(ownerId)).state === 'done', 'распаковка');
  assert.strictEqual(granted.length, 2);
  assert.strictEqual((await rig.status(ownerId)).copy, true, 'владельцу правда как есть');
});

test('уменьшенные копии: readyThumbnail не ждёт ffmpeg — копии нет, значит null и копия в фоне; потом путь к ней', async (t) => {
  const { readyThumbnail, thumbnail } = require('../src/utils/thumbs.js');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'thumbs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const src = path.join(dir, 'cover.png');
  const made = require('child_process').spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=16x16', '-frames:v', '1', src]);
  assert.strictEqual(made.status, 0, String(made.stderr));
  const cache = path.join(dir, '.thumbs');
  assert.strictEqual(await readyThumbnail(src, 360, cache), null, 'копии ещё нет — ответ сразу, без ожидания ffmpeg');
  // Тот же файл уже делается в фоне: thumbnail ждёт ту же работу, а не начинает вторую
  const out = await thumbnail(src, 360, cache);
  assert.ok(out && fs.existsSync(out), String(out));
  assert.strictEqual(await readyThumbnail(src, 360, cache), out, 'готовая копия отдаётся');
  assert.strictEqual(await readyThumbnail(src, 999, cache), null, 'ширина не из списка — исходная');
});

test('telegram: короткие сбои чтения чата молчат в журнале, пока не тянутся дольше 10 минут; 409 и 401 — сразу', async (t) => {
  const { tg } = await telegramRig(t);
  const timeout = Object.assign(new Error('Telegram не ответил'), { reason: 'tg-timeout' });
  const gateway = Object.assign(new Error('Bad Gateway'), { status: 502 });
  const reset = Object.assign(new Error('нет связи с Telegram (ECONNRESET)'), { reason: 'tg-offline' });
  const t0 = 1_000_000;
  assert.strictEqual(tg.pollLoud(timeout, t0), false, 'первый сбой — тихо');
  assert.strictEqual(tg.pollLoud(gateway, t0 + 5 * 60e3), false);
  assert.strictEqual(tg.pollLoud(reset, t0 + 9 * 60e3), false);
  assert.strictEqual(tg.pollLoud(gateway, t0 + 11 * 60e3), true, 'тянется дольше 10 минут — пишем');
  tg.pollFailSince = 0;
  assert.strictEqual(tg.pollLoud(Object.assign(new Error('Conflict'), { status: 409 }), t0 + 20 * 60e3), true);
  assert.strictEqual(tg.pollLoud(gateway, t0 + 21 * 60e3), false, 'после 409 первый короткий сбой тихий');
  tg.pollFailSince = 0;
  assert.strictEqual(tg.pollLoud(Object.assign(new Error('Conflict'), { status: 409 }), t0), true, '409 — сразу');
  assert.strictEqual(tg.pollLoud(Object.assign(new Error('Unauthorized'), { status: 401 }), t0), true, 'неверный токен — сразу');
});

test('telegram: чтение чата — сбой getUpdates не попадает в журнал ошибок, после успеха счёт молчания начинается заново', async (t) => {
  const { tg } = await telegramRig(t, { chat: null });
  await tg.startLink({ lang: 'ru', library: 'http://192.168.1.40/' });
  const errors = [];
  t.mock.method(console, 'error', (...a) => errors.push(a.join(' ')));
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...a) => setImmediate(fn, ...a));
  let round = 0;
  tg.fetch = async (url) => {
    if (!url.endsWith('/getUpdates')) return { status: 200, json: async () => ({ ok: true, result: { username: 'my_rpg_bot' } }) };
    round++;
    if (round === 1) return { status: 502, json: async () => ({ ok: false, description: 'Bad Gateway' }) };
    if (round === 2) { throw new Error('fetch failed'); }
    tg.pending = null; // привязка кончилась — цикл выходит
    return { status: 200, json: async () => ({ ok: true, result: [] }) };
  };
  await tg.poll();
  assert.ok(round >= 3);
  assert.ok(!errors.some((x) => x.includes('[Telegram] Чат:')), 'короткие сбои в «Ошибки» не пишем');
  assert.strictEqual(tg.pollFailSince, 0, 'успех сбросил отсчёт');
});

test('telegram: отправка повторяется при обрыве, 502 и 503 — не больше двух повторов; ошибка клиента (400) не повторяется', async (t) => {
  const { tg } = await telegramRig(t);
  tg.retryMs = 0;
  const run = async (failures) => {
    let n = 0;
    const out = await tg.enqueue(async () => { n++; const f = failures[n - 1]; if (f) throw f; return 'ok'; }).catch((e) => e);
    return { n, out };
  };
  const offline = () => Object.assign(new Error('нет связи с Telegram (ECONNRESET)'), { reason: 'tg-offline' });
  const gateway = () => Object.assign(new Error('Bad Gateway'), { status: 502 });
  const timeout = () => Object.assign(new Error('Telegram не ответил'), { reason: 'tg-timeout' });
  assert.deepStrictEqual(await run([offline()]), { n: 2, out: 'ok' });
  assert.deepStrictEqual(await run([gateway(), offline()]), { n: 3, out: 'ok' });
  assert.strictEqual((await run([timeout()])).n, 1, 'таймаут не повторяем: сообщение могло дойти');
  for (const status of [500, 504]) assert.strictEqual((await run([Object.assign(new Error('x'), { status })])).n, 1, status + ' не повторяем');
  const dead = await run([gateway(), gateway(), gateway()]);
  assert.strictEqual(dead.n, 3, 'после двух повторов сдаёмся');
  assert.strictEqual(dead.out.status, 502);
  const bad = await run([Object.assign(new Error('chat not found'), { status: 400 })]);
  assert.strictEqual(bad.n, 1, '400 — повтор не поможет');
});

test('«Входящие»: архив из ссылки без игры, похожий на новую версию игры из библиотеки, ждёт ответа — заменить или отдельной; без ответа — отдельной', async (t) => {
  const rig = await uploadRig(t);
  const inboxDir = path.join(path.dirname(rig.dir), '_inbox');
  await fsp.mkdir(inboxDir, { recursive: true });
  await fsp.mkdir(path.join(rig.gamesDir, 'Lantern_Witch'));
  rig.svc.libraryRows = async () => [{ id: 'Lantern_Witch', title: 'Lantern Witch', link: '', cover: '' }];
  const put = async (name) => { const p = path.join(inboxDir, name); await fsp.writeFile(p, `body-${name}`); return p; };
  // Не по ссылке (ask нет): как раньше, сразу в работу
  const plain = await rig.svc.importFile(await put('Lantern_Witch-0.8.zip'));
  await rig.until(async () => (await rig.svc.status(plain))?.state === 'done', 'без вопроса — добавлена');

  rig.added.length = 0;
  // По ссылке без игры: вопрос, в работу не идёт
  const id = await rig.svc.importFile(await put('Lantern_Witch-0.9.zip'), { ask: true });
  const st = await rig.svc.status(id);
  assert.strictEqual(st.state, 'match');
  assert.strictEqual(st.match.id, 'Lantern_Witch');
  assert.strictEqual((await rig.svc.list()).find((x) => x.id === id).match.title, 'Lantern Witch');
  await new Promise((r) => setTimeout(r, 100));
  assert.deepStrictEqual(rig.added, [], 'пока не ответили, ничего не добавлено');
  // «Заменить»: цель — та игра, встаёт обновлением
  await rig.svc.answerMatch(id, true);
  await rig.until(async () => (await rig.svc.status(id))?.state === 'done', 'заменена');
  assert.deepStrictEqual(rig.added, [], 'новой игры нет');
  assert.strictEqual(rig.refreshed.at(-1)[0], 'Lantern_Witch');
  await assert.rejects(rig.svc.answerMatch(id, true), (e) => e.status === 409, 'второй раз — отказ');
  // «Отдельной»
  const id2 = await rig.svc.importFile(await put('Lantern_Witch-1.0.rar'), { ask: true });
  assert.strictEqual((await rig.svc.status(id2)).state, 'match');
  await rig.svc.answerMatch(id2, false);
  await rig.until(async () => (await rig.svc.status(id2))?.state === 'done', 'добавлена отдельной');
  assert.strictEqual(rig.added.length, 1);
  // Игры не похожи — вопроса нет
  const id3 = await rig.svc.importFile(await put('Other_Game-1.0.zip'), { ask: true });
  await rig.until(async () => (await rig.svc.status(id3))?.state === 'done', 'не похожа — сразу');
  // Без ответа — через срок встаёт отдельной (срок здесь — мгновенно)
  rig.added.length = 0;
  rig.svc.matchWaitMs = 30;
  const id4 = await rig.svc.importFile(await put('Lantern_Witch-1.1.zip'), { ask: true });
  await rig.until(async () => (await rig.svc.status(id4))?.state === 'done', 'по сроку — отдельной');
  assert.strictEqual(rig.added.length, 1);
});

test('«Загрузить»: метка «другая игра» (fresh) идёт в загрузку только без игры библиотеки', async (t) => {
  const dbService = require('../src/db/database.js');
  const downloads = require('../src/services/downloads.js');
  const myjd = require('../src/services/myjd.js');
  t.mock.method(dbService, 'get', () => ({ get: async () => undefined }));
  const sent = [];
  t.mock.method(myjd, 'send', async (...args) => { sent.push(args); return { started: true }; });
  await downloads.startUrl('https://mega.nz/file/AbCd#Key', { title: 'Some Game', fresh: true });
  assert.strictEqual(sent.at(-1)[3].fresh, true);
  await downloads.startUrl('https://mega.nz/file/AbCd#Key', { title: 'Some Game', game: 'Own_Game', fresh: true });
  assert.ok(!('fresh' in sent.at(-1)[3]), 'с целью метка не нужна');
  await downloads.startUrl('https://mega.nz/file/AbCd#Key', { title: 'Some Game' });
  assert.ok(!('fresh' in sent.at(-1)[3]));
});

test('«Входящие»: «Заменить» на убранную игру — отказ, и архив не остаётся без срока; таймер и кнопка одновременно — отвечает один', async (t) => {
  const rig = await uploadRig(t);
  const inboxDir = path.join(path.dirname(rig.dir), '_inbox');
  await fsp.mkdir(inboxDir, { recursive: true });
  await fsp.mkdir(path.join(rig.gamesDir, 'Lantern_Witch'));
  rig.svc.libraryRows = async () => [{ id: 'Lantern_Witch', title: 'Lantern Witch', link: '', cover: '' }];
  const put = async (name) => { const p = path.join(inboxDir, name); await fsp.writeFile(p, `body-${name}`); return p; };
  const id = await rig.svc.importFile(await put('Lantern_Witch-0.9.zip'), { ask: true });
  assert.strictEqual((await rig.svc.status(id)).state, 'match');
  // Игру убрали, пока вопрос висел
  await fsp.rm(path.join(rig.gamesDir, 'Lantern_Witch'), { recursive: true });
  await assert.rejects(rig.svc.answerMatch(id, true));
  assert.strictEqual((await rig.svc.status(id)).state, 'match', 'архив ждёт дальше');
  assert.ok(rig.svc.matchTimers.has(id), 'срок не потерян: без ответа архив встанет отдельной игрой');
  // Два ответа сразу: один проходит, второй — 409, итог не перепутан. Замок берёт первый, а не тот, чьё чтение с
  // диска вернулось раньше: иначе «Заменить» на убранную игру брало замок и падало, а «Отдельной» уже получало 409
  const [a, b] = await Promise.allSettled([rig.svc.answerMatch(id, false), rig.svc.answerMatch(id, true)]);
  assert.strictEqual([a, b].filter((x) => x.status === 'fulfilled').length, 1);
  assert.strictEqual([a, b].find((x) => x.status === 'rejected').reason.status, 409);
  assert.strictEqual(a.status, 'fulfilled', 'отвечает первый');
  await rig.until(async () => (await rig.svc.status(id))?.state === 'done', 'добавлена');
  assert.deepStrictEqual([rig.added.length, rig.refreshed.length], [1, 0], 'отдельной, а не заменой');
  assert.ok(!rig.svc.matchTimers.has(id), 'таймер снят');

  // Срок выходит, пока «Заменить» держит замок: таймер не теряет свой ответ с 409 — замена не прошла (игру убрали),
  // и архив встаёт отдельной; а прошла — заменена, лишнего таймера и второй игры нет
  const real = rig.svc.checkTarget;
  const wait = rig.svc.matchWaitMs;
  for (const removed of [true, false]) {
    await fsp.mkdir(path.join(rig.gamesDir, 'Lantern_Witch'), { recursive: true });
    const idN = await rig.svc.importFile(await put(`Lantern_Witch-1.${removed ? 0 : 1}.zip`), { ask: true });
    assert.strictEqual((await rig.svc.status(idN)).state, 'match');
    if (removed) await fsp.rm(path.join(rig.gamesDir, 'Lantern_Witch'), { recursive: true });
    rig.added.length = 0;
    rig.refreshed.length = 0;
    // Проверка игры внутри ответа: срок — прямо сейчас (matchWaitMs = 1, holdMatch), и таймер срабатывает
    // раньше, чем ответ идёт дальше: таймеры Node идут по сроку, 1 мс истекает прежде 30
    rig.svc.checkTarget = async (...args) => {
      rig.svc.checkTarget = real;
      rig.svc.matchWaitMs = 1;
      rig.svc.holdMatch(idN);
      await new Promise((r) => setTimeout(r, 30));
      return real.apply(rig.svc, args);
    };
    const answer = rig.svc.answerMatch(idN, true);
    try {
      if (removed) await assert.rejects(answer, (e) => e.status === 404, 'замена не прошла');
      else await answer;
      await rig.until(async () => (await rig.svc.status(idN))?.state === 'done', removed ? 'по сроку — отдельной' : 'заменена');
      assert.deepStrictEqual([rig.added.length, rig.refreshed.length], removed ? [1, 0] : [0, 1], removed ? 'отдельной' : 'заменой');
      assert.ok(!rig.svc.matchTimers.has(idN), 'лишнего таймера нет');
    } finally {
      // Упавшая проверка не оставляет подмену и срок в 1 мс следующему проходу
      rig.svc.checkTarget = real;
      rig.svc.matchWaitMs = wait;
    }
  }
});
