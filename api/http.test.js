// Текст в stdout тестового файла ломает запускатель: Node разбирает этот поток как свои сообщения, и строка с кириллицей или
// эмодзи, пришедшая одним куском с сообщением, даёт «Unable to deserialize cloned data» и срывает весь файл (то в CI, то нет,
// как повезёт с кусками). Журнал приложения поэтому идёт в stderr. Ставим до загрузки приложения
console.log = console.info = console.debug = console.error;
// Проверки HTTP-слоя: настоящее приложение из server.js на свободном порту и настоящая база во
// временной папке. Правила и сервисы проверяют tests/server.*.test.js — здесь только то, как всё собрано
// вместе: вход, защита API от страниц игр, проверка id в адресе, лимиты тела, раздача файлов
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
// Всё это — до подключения server.js: настройки читаются при загрузке модулей
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-http-'));
process.env.GAMES_DIR = root;
// Ключ сессии — из базы, как без .env: он подписывает адреса игр, но в куке его больше нет
delete process.env.SESSION_SECRET;
// Модель распознавания картинок галереи (85 МБ) тесты не качают
process.env.GALLERY_VISION = '0';
// Запросов тесты делают почти на весь предел ограничителя API (200) — с запасом, иначе новый тест роняет последние
process.env.API_RATE_LIMIT = '4000';
// Игры — на своём адресе, как у обычной установки
delete process.env.GAME_ISOLATION;
process.env.GAME_PORT = '8081';
// Своя база Redis (номер 15): в dev тот же Redis обслуживает живой сервер, и его кэш списка игр
// не должен смешиваться с тестовым
const redisUrl = new URL(process.env.REDIS_URL || 'redis://redis:6379');
redisUrl.pathname = '/15';
process.env.REDIS_URL = redisUrl.toString();
const { app, io, server: ioServer } = require('./server.js');
const dbService = require('./src/db/database.js');
// Запрещённые темы (utils/blockedTags.js) — отпечатками; тестам — свой подставной тег «test-blocked», как в tests/common.js
require('./src/utils/blockedTags.js').BLOCKED.add('b9367616c53404cc977f3df7f6a7c79d6ea3576ba0f3696c13567212c01cca71');
const { redisClient } = require('./src/utils/cache.js');
// Паузы и отказы сайтов (utils/sitePace.js) в тестах не копятся: каждый начинает с чистого состояния и без ожидания
const sitePace = require('./src/utils/sitePace.js');
test.beforeEach(() => sitePace.reset());
const COOKIE = process.env.AUTH_COOKIE_NAME || 'auth_token';
const GAME = 'Test_Game';
const USER = 'owner';
const PASS = 'correct horse battery staple';
// Картинка 1×1: обложка в _media и такая же вне папки игр — для проверки выхода за её пределы
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const outside = path.join(os.tmpdir(), `${path.basename(root)}-outside.png`);
let server;
let port;
let cookie = '';
// Запрос модулем http, а не fetch: так можно поставить любые заголовки, в том числе Sec-Fetch-Site
function call(method, urlPath, { headers = {}, json, auth = true, raw: rawBody } = {}) {
    return new Promise((resolve, reject) => {
        const body = rawBody !== undefined ? rawBody : json === undefined ? undefined : JSON.stringify(json);
        const req = http.request({
            host: '127.0.0.1', port, path: urlPath, method,
            headers: {
                ...(body === undefined ? {} : { 'content-type': rawBody !== undefined ? 'image/jpeg' : 'application/json', 'content-length': Buffer.byteLength(body) }),
                ...(auth && cookie ? { cookie: `${COOKIE}=${cookie}` } : {}),
                ...headers,
            },
        }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                const raw = Buffer.concat(chunks);
                let data = null;
                try { data = JSON.parse(raw.toString()); } catch {}
                resolve({ status: res.statusCode, headers: res.headers, raw, data });
            });
        });
        req.on('error', reject);
        if (body !== undefined) req.write(body);
        req.end();
    });
}
const cookieFrom = (res) => {
    const line = (res.headers['set-cookie'] || []).find((c) => c.startsWith(`${COOKIE}=`)) || '';
    return { value: line.split(';')[0].slice(COOKIE.length + 1), line };
};
const login = async (password = PASS) => call('POST', '/api/login', { json: { username: USER, password }, auth: false });
test.before(async () => {
    // Сеть в этих тестах не нужна: если какой-то путь всё же пойдёт наружу — пусть падает сразу
    globalThis.fetch = async () => { throw new Error('сеть в тестах HTTP-слоя не используется'); };
    // Часть служб ходит модулем https, а не fetch: иначе тесты спрашивали бы настоящие сайты, и их отказ
    // (пауза службы на 10 минут) делал ответы разными между прогонами
    const https = require('https');
    https.get = https.request = () => { throw new Error('сеть в тестах HTTP-слоя не используется'); };
    await redisClient.flushDb().catch(() => {});
    await dbService.init(root);

    // Игра — папка и строка в базе с уже найденными данными: поиск данных здесь не нужен
    fs.mkdirSync(path.join(root, GAME, 'www', 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, GAME, 'www', 'index.html'), '<!doctype html><title>Test</title>');
    fs.writeFileSync(path.join(root, GAME, 'www', 'data', 'System.json'), JSON.stringify({ gameTitle: 'Test Game' }));
    fs.mkdirSync(path.join(root, '_media', GAME), { recursive: true });
    fs.writeFileSync(path.join(root, '_media', GAME, 'cover-0123456789.png'), PNG);
    fs.writeFileSync(outside, PNG);
    await dbService.get().run(
        `INSERT INTO games (id, title, cover, tags, description, rating, lastPlayed, addedAt, scraped, ready, size, meta_status)
         VALUES (?, 'Test Game', ?, '[]', '', 0, 0, ?, 1, 1, 1024, 'ok')`,
        [GAME, `_media/${GAME}/cover-0123456789.png`, Date.now()]
    );

    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    port = server.address().port;
});
test.after(async () => {
    server?.close();
    await redisClient.flushDb().catch(() => {});
    await dbService.get().close().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { force: true });
});
test('вход: учётная запись создаётся один раз, без куки закрыто всё, кроме входа', async () => {
    assert.deepStrictEqual((await call('GET', '/api/setup/status')).data, { initialized: false });
    assert.strictEqual((await call('POST', '/api/setup/init', { json: { username: USER, password: '123' } })).status, 400, 'короткий пароль');
    assert.strictEqual((await call('POST', '/api/setup/init', { json: { username: USER, password: PASS } })).status, 200);
    assert.strictEqual((await call('POST', '/api/setup/init', { json: { username: 'intruder', password: PASS } })).status, 403, 'второй раз — нет');
    assert.deepStrictEqual((await call('GET', '/api/setup/status')).data, { initialized: true });

    for (const [method, url] of [['GET', '/api/games'], ['GET', '/api/backup'], ['GET', `/api/saves/${GAME}`], ['POST', `/api/play/${GAME}`], ['POST', '/api/check']]) {
        assert.strictEqual((await call(method, url)).status, 401, `${method} ${url} без входа`);
    }

    assert.strictEqual((await login('wrong password')).status, 401);
    const ok = await login();
    assert.strictEqual(ok.status, 200);
    const { value, line } = cookieFrom(ok);
    assert.ok(value.length >= 64, 'кука со входом этого устройства');
    assert.notStrictEqual(value, dbService.getSessionToken(), 'общий ключ сессии в куку не попадает');
    assert.match(line, /HttpOnly/i, 'скрипт страницы куку не прочитает');
    assert.match(line, /SameSite=Lax/i);
    cookie = value;

    const list = await call('GET', '/api/games');
    assert.strictEqual(list.status, 200);
    assert.deepStrictEqual(list.data.map((g) => [g.id, g.displayTitle]), [[GAME, 'Test Game']]);
});
test('API отвечает только страницам библиотеки: страница игры и чужой сайт получают 403', async () => {
    const games = (headers) => call('GET', '/api/games', { headers }).then((r) => r.status);
    assert.strictEqual(await games({ 'sec-fetch-site': 'same-origin' }), 200);
    assert.strictEqual(await games({ 'sec-fetch-site': 'none' }), 200, 'адрес набран руками');
    assert.strictEqual(await games({}), 200, 'не браузер (curl): заголовков нет, но и чужого кода нет');
    assert.strictEqual(await games({ 'sec-fetch-site': 'same-site' }), 403, 'сервер игр — тот же хост, другой порт');
    assert.strictEqual(await games({ 'sec-fetch-site': 'cross-site' }), 403);
    // Старый браузер без Sec-Fetch-Site: смотрим Origin
    assert.strictEqual(await games({ origin: 'http://127.0.0.1:8081' }), 403, 'Origin с порта игр');
    assert.strictEqual(await games({ origin: `http://127.0.0.1:${port}` }), 200);
    // Проверка стоит раньше входа: чужой сайт не может даже попробовать войти от имени посетителя
    const fromOtherSite = await call('POST', '/api/login', { json: { username: USER, password: PASS }, auth: false, headers: { 'sec-fetch-site': 'cross-site' } });
    assert.strictEqual(fromOtherSite.status, 403);
});
test('сервер игр: перед рамкой страница спрашивает /ready — эта ли библиотека на адресе игр', async () => {
    const { createGameApp } = require('./src/routes/play.js');
    const play = (await call('POST', `/api/play/${GAME}`)).data;
    assert.strictEqual(play.mode, 'frame');
    assert.strictEqual(play.check, play.path.replace(/^\/g\//, '/ready/').replace(/\/$/, ''), 'тот же ключ, что и в адресе игры');

    const listen = async (secret) => {
        const srv = createGameApp({ secret, store: { list: async () => [] }, publicDir: path.join(__dirname, 'public') }).listen(0, '127.0.0.1');
        await new Promise((r) => srv.once('listening', r));
        return srv;
    };
    const get = (srv, url) => new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: srv.address().port, path: url }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
        }).on('error', reject);
    });
    const ours = await listen(() => dbService.getSessionToken());
    const other = await listen(() => 'ключ другой установки');
    try {
        const ok = await get(ours, play.check);
        assert.deepStrictEqual([ok.status, JSON.parse(ok.body)], [200, { mimikin: true }]);
        assert.strictEqual(ok.headers['access-control-allow-origin'], '*', 'спрашивает страница с другого адреса');
        assert.strictEqual(ok.headers['set-cookie'], undefined);
        // Другая установка на этом порту: страница должна прочитать отказ, поэтому CORS есть и у него
        const foreign = await get(other, play.check);
        assert.strictEqual(foreign.status, 403);
        assert.strictEqual(foreign.headers['access-control-allow-origin'], '*');
        assert.strictEqual((await get(ours, `/ready/${'0'.repeat(32)}/${GAME}`)).status, 403);
        assert.strictEqual((await get(ours, `/ready/${'0'.repeat(32)}/..%2F..`)).status, 403);
        // CORS — только у этого ответа: остальному на сервере игр он не нужен
        assert.strictEqual((await get(ours, `/saves/${play.check.split('/')[2]}/${GAME}`)).headers['access-control-allow-origin'], undefined);
    } finally {
        ours.close();
        other.close();
    }
});
test('за прокси (TRUST_PROXY): адрес посетителя и HTTPS — из заголовков, только если им верим', async () => {
    const WRONG = { json: { username: USER, password: 'not it' }, auth: false };
    const left = (res) => Number(res.headers['ratelimit-remaining']);
    const secure = (res) => /;\s*secure/i.test(cookieFrom(res).line);
    const https = { 'x-forwarded-proto': 'https' };
    const loginVia = (headers) => call('POST', '/api/login', { json: { username: USER, password: PASS }, auth: false, headers });

    // По умолчанию не верим: X-Forwarded-For пишет сам посетитель, подменой счётчик попыток не сбросить, а по HTTP кука без Secure
    const first = await call('POST', '/api/login', { ...WRONG, headers: { 'x-forwarded-for': '198.51.100.1' } });
    const second = await call('POST', '/api/login', { ...WRONG, headers: { 'x-forwarded-for': '198.51.100.2' } });
    assert.strictEqual(first.status, 401);
    assert.strictEqual(left(second), left(first) - 1, 'подделанный адрес считается вместе с настоящим');
    assert.strictEqual(secure(await loginVia(https)), false, 'подделанный X-Forwarded-Proto не делает куку Secure');
    assert.strictEqual(secure(await loginVia({})), false);

    app.set('trust proxy', 1);
    try {
        // Каждому посетителю за прокси — свой счётчик
        const a = await call('POST', '/api/login', { ...WRONG, headers: { 'x-forwarded-for': '198.51.100.11' } });
        const a2 = await call('POST', '/api/login', { ...WRONG, headers: { 'x-forwarded-for': '198.51.100.11' } });
        const b = await call('POST', '/api/login', { ...WRONG, headers: { 'x-forwarded-for': '198.51.100.12' } });
        assert.deepStrictEqual([left(a), left(a2), left(b)], [9, 8, 9]);
        // Посетитель дописал адрес от себя: прокси ставит настоящий последним, берётся он
        const spoof = await call('POST', '/api/login', { ...WRONG, headers: { 'x-forwarded-for': '203.0.113.9, 198.51.100.11' } });
        assert.strictEqual(left(spoof), 7);

        assert.strictEqual(secure(await loginVia(https)), true, 'HTTPS у прокси — кука Secure');
        assert.strictEqual(secure(await loginVia({ 'x-forwarded-proto': 'http' })), false, 'домашняя сеть по HTTP: с Secure браузер куку не сохранит');
        assert.strictEqual(secure(await loginVia({})), false);
    } finally {
        app.set('trust proxy', false);
    }
});
test('страница за прокси на порту, совпавшем с GAME_PORT: браузер с Sec-Fetch-Site пропускаем', async () => {
    const games = async (headers) => (await call('GET', '/api/games', { headers })).status;
    assert.strictEqual(await games({ 'sec-fetch-site': 'same-origin', origin: 'https://library.example:8081' }), 200);
    assert.strictEqual(await games({ 'sec-fetch-site': 'same-site', origin: 'https://games.example:8081' }), 403);
    assert.strictEqual(await games({ origin: 'null' }), 403, 'старый браузер, страница в песочнице');
});
test('id игры в адресе: точки и слэши не проходят ни в один маршрут', async () => {
    assert.strictEqual((await call('DELETE', '/api/games/%2e%2e')).status, 400);
    assert.strictEqual((await call('DELETE', '/api/games/..%2F..%2Fetc')).status, 400);
    assert.strictEqual((await call('POST', '/api/games/%2e%2e/meta', { json: { rating: 5 } })).status, 400);
    assert.strictEqual((await call('GET', '/api/saves/%2e%2e')).status, 400);
    assert.strictEqual((await call('GET', '/api/saves/.history')).status, 400, 'служебная папка сейвов');
    assert.strictEqual((await call('POST', '/api/play/%2e%2e')).status, 404);
    assert.strictEqual((await call('POST', '/api/play/_saves')).status, 404, 'служебная папка — не игра');
    // Ничего не удалилось: ни папка игр, ни база
    assert.ok(fs.existsSync(path.join(root, 'library.db')));
    assert.ok(fs.existsSync(path.join(root, GAME, 'www', 'index.html')));
});
test('тело запроса: больше 1 МБ — 413 до любого маршрута; сейвам можно больше', async () => {
    const big = 'x'.repeat(2 * 1024 * 1024);
    assert.strictEqual((await call('POST', `/api/games/${GAME}/meta`, { json: { status: big } })).status, 413);

    const saved = await call('POST', `/api/saves/${GAME}/${encodeURIComponent('RPG File1')}`, { json: { value: big, updatedAt: Date.now() } });
    assert.strictEqual(saved.status, 200);
    assert.deepStrictEqual(saved.data, { success: true });
    const saves = await call('GET', `/api/saves/${GAME}`);
    assert.strictEqual(saves.data['RPG File1'].value.length, big.length);
    assert.strictEqual((await call('POST', `/api/saves/${GAME}/x`, { json: { value: 42 } })).status, 400, 'сейв — только строка');
});
test('статус и оценка игры: только допустимые значения, изменения сразу видны в списке', async () => {
    assert.strictEqual((await call('POST', `/api/games/${GAME}/meta`, { json: { status: 'evil' } })).status, 400);
    assert.strictEqual((await call('POST', `/api/games/${GAME}/meta`, { json: { status: 'done', rating: 4 } })).status, 200);
    const game = (await call('GET', '/api/games')).data.find((g) => g.id === GAME);
    assert.deepStrictEqual([game.status, game.rating], ['done', 4], 'кэш списка сброшен');
    assert.strictEqual((await call('POST', '/api/games/Nope/meta', { json: { rating: 1 } })).status, 404);
});
test('файлы: картинки — только со входом и только из папки игр, код игры с адреса библиотеки не отдаётся', async () => {
    const coverUrl = `/_media/${GAME}/cover-0123456789.png`;
    assert.strictEqual((await call('GET', coverUrl, { auth: false })).status, 401);
    const cover = await call('GET', coverUrl);
    assert.strictEqual(cover.status, 200);
    assert.match(cover.headers['content-type'], /^image\/png/);
    assert.strictEqual(cover.headers['x-content-type-options'], 'nosniff');
    assert.ok(cover.raw.equals(PNG));

    // Картинка рядом с папкой игр — за её пределами: не отдаём
    assert.strictEqual((await call('GET', `/..%2F${path.basename(outside)}`)).status, 403);

    // Страница игры с адреса библиотеки не открывается: её код запустился бы со входом в библиотеку
    const page = await call('GET', `/${GAME}/www/index.html`);
    assert.strictEqual(page.status, 302);
    assert.strictEqual(page.headers.location, `/?play=${GAME}`);

    const play = await call('POST', `/api/play/${GAME}`);
    assert.strictEqual(play.data.mode, 'frame');
    assert.strictEqual(play.data.port, '8081');
    assert.match(play.data.path, new RegExp(`^/g/[0-9a-f]{32}/${GAME}/$`));
    assert.strictEqual((await call('POST', '/api/play/Nope')).status, 404);
});
test('обложка: какая вернётся вместо своей, видно заранее и без изменений; сброс ставит именно её', async () => {
    const custom = `_media/${GAME}/cover_custom_1.png`;
    const found = `_media/${GAME}/cover-abcdef0123.jpg`;
    const coverNow = async () => (await dbService.get().get('SELECT cover FROM games WHERE id = ?', [GAME])).cover;
    const before = await coverNow();
    fs.writeFileSync(path.join(root, custom), PNG);
    fs.writeFileSync(path.join(root, found), PNG);
    await dbService.get().run('UPDATE games SET cover = ? WHERE id = ?', [custom, GAME]);
    try {
        const peek = await call('GET', `/api/games/${GAME}/cover/found`);
        assert.deepStrictEqual([peek.status, peek.data.coverPath], [200, found]);
        assert.strictEqual(await coverNow(), custom, 'в базе — по-прежнему своя');
        assert.ok(fs.existsSync(path.join(root, custom)), 'своя обложка на месте');
        assert.strictEqual((await call('GET', '/api/games/Nope/cover/found')).status, 404);

        const reset = await call('DELETE', `/api/games/${GAME}/cover`);
        assert.deepStrictEqual([reset.status, reset.data.coverPath], [200, found]);
        assert.strictEqual(await coverNow(), found);
        assert.ok(!fs.existsSync(path.join(root, custom)), 'своя обложка удалена');
    } finally {
        fs.rmSync(path.join(root, custom), { force: true });
        fs.rmSync(path.join(root, found), { force: true });
        await dbService.get().run('UPDATE games SET cover = ? WHERE id = ?', [before, GAME]);
        await redisClient.flushDb().catch(() => {});
    }
});
test('полная проверка: до первой — пустой итог; запуск и отмена отвечают сразу, ход — по сокету', async (t) => {
    assert.deepStrictEqual((await call('GET', '/api/check')).data, { running: false, steps: [] });
    // Саму проверку здесь не запускаем: она пошла бы в сеть и по очереди поиска. Шаги — в tests/server.sources.test.js
    const fullCheck = require('./src/services/fullcheck.js');
    const start = t.mock.method(fullCheck, 'start', async () => ({ running: true, steps: [] }));
    const res = await call('POST', '/api/check');
    assert.deepStrictEqual([res.status, res.data.running, start.mock.callCount()], [200, true, 1]);
    const cancel = t.mock.method(fullCheck, 'cancel', async () => ({ running: true, cancelling: true, steps: [] }));
    const stop = await call('POST', '/api/check/cancel');
    assert.deepStrictEqual([stop.status, stop.data.cancelling, cancel.mock.callCount()], [200, true, 1]);
    assert.strictEqual((await call('POST', '/api/check/cancel', { auth: false })).status, 401);
});
test('смена пароля: нужен прежний; другие устройства выходят, это остаётся со входом', async () => {
    const NEW = 'another long passphrase';
    assert.strictEqual((await call('POST', '/api/account/password', { json: { current: PASS, next: NEW }, auth: false })).status, 401, 'без входа — нет');
    assert.strictEqual((await call('POST', '/api/account/password', { json: { current: 'wrong', next: NEW } })).status, 401, 'прежний неверный');
    assert.strictEqual((await call('POST', '/api/account/password', { json: { current: PASS, next: '12' } })).status, 400, 'короткий');
    const other = cookieFrom(await login()).value;
    const res = await call('POST', '/api/account/password', { json: { current: PASS, next: NEW } });
    assert.deepStrictEqual([res.status, res.data.otherDevicesSignedOut], [200, true]);
    assert.strictEqual(cookieFrom(res).value, '', 'это устройство остаётся с прежней кукой');
    assert.strictEqual((await call('GET', '/api/games')).status, 200, 'это устройство — со входом');
    assert.strictEqual((await call('GET', '/api/games', { headers: { cookie: `${COOKIE}=${other}` }, auth: false })).status, 401, 'другое устройство — нет');
    assert.strictEqual((await login(NEW)).status, 200);
    // Вернуть как было — следующим проверкам нужен прежний пароль
    const back = await call('POST', '/api/account/password', { json: { current: NEW, next: PASS } });
    assert.strictEqual(back.status, 200);
    assert.strictEqual((await call('GET', '/api/games')).status, 200);
});
test('сервер не падает от адреса: имя длиннее 255 байт — 404, «constructor» вместо имени настройки — 404', async () => {
    // stat по такому имени бросает ENAMETOOLONG: раньше это роняло весь процесс
    const long = await call('GET', `/${'a'.repeat(300)}/x.png`);
    assert.strictEqual(long.status, 404);
    assert.strictEqual((await call('GET', `/${encodeURIComponent('я'.repeat(200))}/index.html`)).status, 404, '255 — в байтах, не в знаках');
    for (const name of ['constructor', 'toString', '__proto__']) {
        assert.strictEqual((await call('POST', `/api/settings/${name}`, { json: { key: 'x' } })).status, 404, name);
        assert.strictEqual((await call('POST', '/api/settings/options', { json: { name, value: 1 } })).status, 404, name);
    }
    assert.strictEqual((await call('GET', '/api/games')).status, 200, 'сервер жив');
});
test('настройки: ключ ScraperAPI — в базе, наружу только хвост; пустой — убрать', async (t) => {
    // Ключ из .env главнее: с ним поле в настройках только для чтения
    const envKey = process.env.SCRAPER_API_KEY;
    t.after(() => { if (envKey === undefined) delete process.env.SCRAPER_API_KEY; else process.env.SCRAPER_API_KEY = envKey; });
    process.env.SCRAPER_API_KEY = 'fromenv0123456789zz';
    assert.deepStrictEqual((await call('GET', '/api/settings')).data.scraper, { set: true, fromEnv: true, tail: '89zz' });
    assert.strictEqual((await call('POST', '/api/settings/scraper', { json: { key: 'abcdef0123456789abcd' } })).status, 409);
    delete process.env.SCRAPER_API_KEY;
    assert.deepStrictEqual((await call('GET', '/api/settings')).data.scraper, { set: false, fromEnv: false, tail: '' });
    assert.strictEqual((await call('POST', '/api/settings/scraper', { json: { key: 'not a key!' } })).status, 400);
    const saved = await call('POST', '/api/settings/scraper', { json: { key: 'abcdef0123456789abcd' } });
    assert.deepStrictEqual(saved.data.scraper, { set: true, fromEnv: false, tail: 'abcd' });
    assert.ok(!JSON.stringify(saved.data).includes('abcdef0123'), 'ключ целиком не отдаём');
    // В базе — зашифрованным: файл базы отдельно от ключа шифрования ключа не выдаёт
    const stored = (await dbService.get().get("SELECT value FROM settings WHERE key = 'scraper_api_key'")).value;
    assert.ok(stored.startsWith('enc1:') && !stored.includes('abcdef0123'), 'в базе не открытым текстом');
    const { unseal } = require('./src/utils/secrets.js');
    assert.strictEqual(unseal(stored, 'scraper_api_key'), 'abcdef0123456789abcd');
    assert.strictEqual(unseal(stored, 'telegram_bot_token'), null, 'шифр привязан к строке: в другую не подложить');
    assert.deepStrictEqual((await call('POST', '/api/settings/scraper', { json: { key: '' } })).data.scraper.set, false);
    assert.match((await call('GET', '/api/settings')).data.version, /^\d+\.\d+\.\d+$/);
});
test('настройки: свой список запретов — «уже всегда» у записей, которые встроенное ловит; .env главнее', async (t) => {
    const env = process.env.BLOCKED_TAGS;
    delete process.env.BLOCKED_TAGS;
    t.after(async () => { await call('POST', '/api/settings/blocked', { json: { key: '' } }); if (env !== undefined) process.env.BLOCKED_TAGS = env; });
    assert.strictEqual((await call('POST', '/api/settings/blocked', { json: { key: 'gore\n!!' } })).status, 400, 'слово хотя бы из двух букв');
    const saved = await call('POST', '/api/settings/blocked', { json: { key: 'Spiders,\ntoddler\nspiders\n猫耳' } });
    assert.strictEqual(saved.status, 200);
    assert.deepStrictEqual([saved.data.blocked.list, saved.data.blocked.also], ['Spiders\ntoddler\n猫耳', ['toddler']]);
    assert.deepStrictEqual((await call('GET', '/api/settings')).data.blocked.also, ['toddler'], 'и при чтении');
    process.env.BLOCKED_TAGS = 'こども';
    require('./src/utils/blockedTags.js').ownerRefresh();
    const fromEnv = (await call('GET', '/api/settings')).data.blocked;
    assert.deepStrictEqual([fromEnv.fromEnv, fromEnv.list, fromEnv.also], [true, 'こども', ['こども']]);
    assert.strictEqual((await call('POST', '/api/settings/blocked', { json: { key: 'x1' } })).status, 409);
    delete process.env.BLOCKED_TAGS;
    require('./src/utils/blockedTags.js').ownerRefresh();
});
test('настройки: нейросеть — ключ проверяет сама служба, в базе он зашифрован; не принят — не сохраняем', async (t) => {
    const { secret, unseal } = require('./src/utils/secrets.js');
    const env = process.env.LLM_API;
    delete process.env.LLM_API;
    // Служба как у OpenAI: список моделей — только с верным ключом. Сеть в этих тестах выключена — отвечает подмена fetch
    // (настоящий запрос по HTTP проверяет tests/server.translate.test.js, «llm.check»)
    const base = 'http://llm.test:1234/v1';
    const asked = [];
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        const auth = opts?.headers?.Authorization || '';
        asked.push([String(url), auth]);
        const ok = String(url).startsWith('https://api.deepseek.com/') || (String(url) === `${base}/models` && auth === 'Bearer good-key');
        return { ok, status: ok ? 200 : 401, text: async () => '{}' };
    });
    t.after(async () => {
        await call('POST', '/api/settings/llm', { json: { key: '' } });
        if (env !== undefined) process.env.LLM_API = env;
    });
    assert.strictEqual((await call('POST', '/api/settings/llm', { json: { key: 'not-a-key' } })).data.reason, 'bad');
    assert.strictEqual((await call('POST', '/api/settings/llm', { json: { key: 'http://u:p@host/v1 m k' } })).data.reason, 'bad', 'логин в адресе — нет');
    const refused = await call('POST', '/api/settings/llm', { json: { key: `${base} qwen3 wrong-key` } });
    assert.deepStrictEqual([refused.status, refused.data.reason], [400, 'refused']);
    assert.match(refused.data.error, /не принял ключ/);
    assert.strictEqual(secret('llm'), '', 'не принят — не сохранён');

    const saved = await call('POST', '/api/settings/llm', { json: { key: `${base}  qwen3 good-key` } });
    assert.deepStrictEqual([saved.status, saved.data.llm, saved.data.checked], [200, { set: true, fromEnv: false, tail: '-key' }, true]);
    assert.ok(!JSON.stringify(saved.data).includes('good-key'), 'ключ наружу не отдаём');
    const stored = (await dbService.get().get("SELECT value FROM settings WHERE key = 'llm_api'")).value;
    assert.ok(stored.startsWith('enc1:') && !stored.includes('good-key'), 'в базе не открытым текстом');
    assert.strictEqual(unseal(stored, 'llm_api'), `${base}|qwen3|good-key`);
    assert.ok(require('./src/routes/backup.js').PRIVATE_SETTINGS.includes('llm_api'), 'в резервную копию не попадает');

    // Голый ключ — DeepSeek: проверяем у них
    const key = 'sk-0123456789abcdef0123456789abcdef';
    assert.strictEqual((await call('POST', '/api/settings/llm', { json: { key } })).data.llm.tail, 'cdef');
    assert.deepStrictEqual(asked.pop(), ['https://api.deepseek.com/models', `Bearer ${key}`]);
    assert.strictEqual(secret('llm'), key);
});
test('настройки: MyJDownloader — форма с сохранённым; устройство и папку меняем без пароля, если почта та же', async (t) => {
    const myjd = require('./src/services/myjd.js');
    const seen = [];
    t.mock.method(myjd, 'check', async (v) => { seen.push(JSON.parse(v)); return { ok: true }; });
    const env = process.env.MYJD_LOGIN;
    delete process.env.MYJD_LOGIN;
    t.after(async () => { await call('POST', '/api/settings/myjd', { json: { key: '' } }); if (env !== undefined) process.env.MYJD_LOGIN = env; });
    const first = await call('POST', '/api/settings/myjd', { json: { key: JSON.stringify({ email: 'Me@x.org', password: 'pw', device: 'server', folder: '/output' }) } });
    assert.deepStrictEqual(first.data.myjd, { set: true, fromEnv: false, tail: '', email: 'Me@x.org', device: 'server', folder: '/output' });
    const moved = await call('POST', '/api/settings/myjd', { json: { key: JSON.stringify({ email: 'me@x.org', device: 'mac', folder: '/output/mac' }) } });
    assert.strictEqual(moved.status, 200);
    assert.deepStrictEqual([moved.data.myjd.device, moved.data.myjd.folder], ['mac', '/output/mac']);
    assert.ok(seen[1].loginSecret === seen[0].loginSecret && seen[1].deviceSecret === seen[0].deviceSecret, 'вход — прежний, проверен с новым устройством');
    assert.ok(!JSON.stringify(moved.data).includes(seen[0].loginSecret), 'суммы для входа наружу не отдаём');
    assert.strictEqual((await call('POST', '/api/settings/myjd', { json: { key: JSON.stringify({ email: 'other@x.org', device: 'mac' }) } })).status, 400, 'другая почта — без пароля нельзя');
});
test('настройки: параметры из .env — и на сайте; помощник обновлений — зашифрованным; что только на сервере — без секретов', async (t) => {
    const env = process.env.DISK_WARN_GB;
    t.after(() => { if (env === undefined) delete process.env.DISK_WARN_GB; else process.env.DISK_WARN_GB = env; });
    delete process.env.DISK_WARN_GB;
    assert.strictEqual((await call('GET', '/api/settings')).data.options.disk_warn_gb.value, 10);
    assert.strictEqual((await call('POST', '/api/settings/options', { json: { name: 'disk_warn_gb', value: 'много' } })).status, 400);
    assert.strictEqual((await call('POST', '/api/settings/options', { json: { name: 'nope', value: 1 } })).status, 404);
    const ok = await call('POST', '/api/settings/options', { json: { name: 'disk_warn_gb', value: 25 } });
    assert.strictEqual(ok.data.options.disk_warn_gb.value, 25);
    assert.strictEqual((await dbService.get().get("SELECT value FROM settings WHERE key = 'disk_warn_gb'")).value, '25');
    process.env.DISK_WARN_GB = '7';
    assert.strictEqual((await call('POST', '/api/settings/options', { json: { name: 'disk_warn_gb', value: 30 } })).status, 409, 'в .env — менять там');
    delete process.env.DISK_WARN_GB;
    assert.strictEqual((await call('POST', '/api/settings/options', { json: { name: 'disk_warn_gb', value: null } })).data.options.disk_warn_gb.value, 10);

    assert.strictEqual((await call('POST', '/api/settings/updater', { json: { key: JSON.stringify({ url: 'http://user:pw@helper/v1/update', token: 't' }) } })).status, 400, 'логин в адресе — нет');
    for (const url of ['ftp://helper/v1/update', 'http://helper/v1/update?token=x', 'http://helper/v1#x']) {
        assert.strictEqual((await call('POST', '/api/settings/updater', { json: { key: JSON.stringify({ url, token: 't' }) } })).status, 400, url);
    }
    // Проверка обновлений: выкл и вкл — булевым из интерфейса
    assert.strictEqual((await call('POST', '/api/settings/options', { json: { name: 'update_check', value: false } })).data.options.update_check.value, false);
    assert.strictEqual((await dbService.get().get("SELECT value FROM settings WHERE key = 'update_check'")).value, 'false');
    assert.strictEqual((await call('POST', '/api/settings/options', { json: { name: 'update_check', value: true } })).data.options.update_check.value, true);
    assert.strictEqual((await call('POST', '/api/settings/options', { json: { name: 'update_check', value: null } })).status, 200);
    const saved = await call('POST', '/api/settings/updater', { json: { key: JSON.stringify({ url: 'http://mimikin-update:8080/v1/update', token: 'tok123' }) } });
    assert.deepStrictEqual(saved.data.updater, { set: true, fromEnv: false, tail: '' });
    assert.ok((await dbService.get().get("SELECT value FROM settings WHERE key = 'update_helper'")).value.startsWith('enc1:'));
    assert.strictEqual((await call('POST', '/api/settings/updater', { json: { key: '' } })).data.updater.set, false);

    const srv = (await call('GET', '/api/settings/server')).data;
    assert.ok(['env', 'file'].includes(srv.secretsKey) && typeof srv.isolation === 'boolean');
    assert.ok(!JSON.stringify(srv).includes('redis://'), 'адрес Redis (в нём бывает пароль) не отдаём');
});
test('«Загрузить»: в JDownloader — только известные файлообменники, собранные сервером; ключ записи — только свой вид', async () => {
    const bad = [{}, { url: 123 }, { url: 'https://evil.example/post/' }, { url: 'http://mega.nz/file/a#b' }, { url: 'https://user:pw@mega.nz/file/a' },
        { url: 'https://store.steampowered.com/app/1' }, { url: 'https://moon-studio.itch.io/y' }];
    for (const body of bad) assert.strictEqual((await call('POST', '/api/downloads', { json: body })).status, 400, JSON.stringify(body));
    assert.strictEqual((await call('POST', '/api/downloads', { auth: false, json: { url: 'https://mega.nz/file/AbCd#Key' } })).status, 401, 'без входа закрыто');
    // Годный адрес, а MyJDownloader не настроен — «сначала подключите»
    for (const body of [{ url: 'https://mega.nz/file/AbCd#Key' }, { url: 'https://mega.nz/file/AbCd#Key', title: 'Lantern Witch', version: 'v1.2', game: 'Own_Game' }]) {
        const r = await call('POST', '/api/downloads', { json: body });
        assert.deepStrictEqual([r.status, r.data.reason], [409, 'off'], JSON.stringify(body));
    }
    assert.strictEqual((await call('DELETE', '/api/downloads/link:0123456789ab')).status, 200);
    assert.strictEqual((await call('DELETE', '/api/downloads/link:xyz')).status, 400);
    assert.strictEqual((await call('DELETE', '/api/downloads/evil:1')).status, 400);
    assert.strictEqual((await call('POST', '/api/downloads/evil:1/retry')).status, 400);
});
test('настройки: токен бота, пароль копий — проверка на сайте, хвост, в копию не попадают', async (t) => {
    const { secret } = require('./src/utils/secrets.js');
    const envs = ['TELEGRAM_BOT_TOKEN', 'BACKUP_PASSWORD'];
    const prev = Object.fromEntries(envs.map((k) => [k, process.env[k]]));
    t.after(() => { for (const k of envs) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; } });
    envs.forEach((k) => delete process.env[k]);
    // Сайт в тесте не настоящий: Telegram принимает только токен с «GOOD»
    const realFetch = globalThis.fetch;
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        const u = String(url);
        if (u.includes('api.telegram.org')) {
            const ok = u.includes('GOOD');
            return { ok, status: ok ? 200 : 401, json: async () => (ok ? { ok: true, result: { username: 'mimikin_test_bot' } } : { ok: false }) };
        }
        return realFetch(url, opts);
    });

    const tokenBad = `123456789:${'a'.repeat(35)}`;
    assert.strictEqual((await call('POST', '/api/settings/telegram', { json: { key: tokenBad } })).data.reason, 'refused');
    assert.strictEqual((await call('POST', '/api/settings/telegram', { json: { key: 'nope' } })).data.reason, 'bad');
    const tokenGood = `123456789:GOOD${'b'.repeat(31)}`;
    const tg = await call('POST', '/api/settings/telegram', { json: { key: tokenGood } });
    assert.deepStrictEqual([tg.status, tg.data.telegram.tail], [200, 'bbbb']);
    assert.strictEqual(require('./src/services/telegram.js').token, tokenGood, 'бот берёт токен из настроек без перезапуска');

    assert.strictEqual((await call('POST', '/api/settings/backup', { json: { key: 'short' } })).status, 400);
    const pass = await call('POST', '/api/settings/backup', { json: { key: 'long-enough-pass' } });
    assert.deepStrictEqual(pass.data.backup, { set: true, fromEnv: false, tail: '' }, 'хвост пароля не показываем');
    assert.ok(!JSON.stringify(pass.data).includes('long-enough') && !JSON.stringify(tg.data).includes('GOOD'), 'наружу значения не уходят');

    // Из .env — главнее, из настроек не поменять
    process.env.BACKUP_PASSWORD = 'from-env-password';
    assert.strictEqual((await call('POST', '/api/settings/backup', { json: { key: 'other-password' } })).status, 409);
    assert.strictEqual(secret('backup'), 'from-env-password');
    delete process.env.BACKUP_PASSWORD;
    assert.strictEqual((await call('POST', '/api/settings/nope', { json: { key: 'x' } })).status, 404);

    // В резервной копии этих ключей нет
    const { PRIVATE_SETTINGS } = require('./src/routes/backup.js');
    for (const key of ['telegram_bot_token', 'backup_password', 'scraper_api_key']) assert.ok(PRIVATE_SETTINGS.includes(key), key);

    for (const name of ['telegram', 'backup']) assert.strictEqual((await call('POST', `/api/settings/${name}`, { json: { key: '' } })).data[name].set, false);
    assert.strictEqual(secret('telegram'), '');
});
test('настройки: любимые теги — маленькими буквами, без повторов, не больше 20', async () => {
    assert.deepStrictEqual((await call('GET', '/api/settings/favorite-tags')).data, { tags: [] });
    const many = Array.from({ length: 30 }, (_, i) => `tag ${i}`);
    const saved = await call('POST', '/api/settings/favorite-tags', { json: { tags: ['Pixel Art', 'pixel art', ' RPG ', '', 'x'.repeat(41), ...many] } });
    assert.strictEqual(saved.status, 200);
    assert.deepStrictEqual(saved.data.tags.slice(0, 3), ['pixel art', 'rpg', 'tag 0']);
    assert.strictEqual(saved.data.tags.length, 20);
    assert.strictEqual((await call('POST', '/api/settings/favorite-tags', { json: { tags: 'rpg' } })).status, 400);
    assert.deepStrictEqual((await call('POST', '/api/settings/favorite-tags', { json: { tags: [] } })).data.tags, []);
});
test('заголовки: сервер не называет себя, браузер не угадывает тип ответа', async () => {
    const res = await call('GET', '/api/setup/status');
    assert.strictEqual(res.headers['x-powered-by'], undefined);
    assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(res.headers['referrer-policy'], 'no-referrer');
});
test('база: журнал WAL и ожидание, если базу держит кто-то ещё', async () => {
    const db = dbService.get();
    assert.strictEqual((await db.get('PRAGMA journal_mode')).journal_mode, 'wal');
    assert.strictEqual((await db.get('PRAGMA busy_timeout')).timeout, 5000);
    // Второе соединение — как sqlite3 из консоли или ночная копия: читает, пока сервер пишет
    const { open } = require('sqlite');
    const sqlite3 = require('sqlite3');
    const other = await open({ filename: path.join(root, 'library.db'), driver: sqlite3.Database });
    try {
        await other.exec('BEGIN');
        assert.strictEqual((await other.get('SELECT COUNT(*) AS n FROM games')).n, 1);
        await db.run("UPDATE games SET rating = 5 WHERE id = ?", [GAME]);
        assert.strictEqual((await other.get('SELECT rating FROM games WHERE id = ?', [GAME])).rating, 4, 'читатель видит свой снимок');
        await other.exec('COMMIT');
        assert.strictEqual((await other.get('SELECT rating FROM games WHERE id = ?', [GAME])).rating, 5);
    } finally {
        await other.close();
    }
});
test('резервная копия: файл архива, отдаётся только со входом', { skip: !hasSevenZip() && 'нет 7zz' }, async () => {
    assert.strictEqual((await call('GET', '/api/backup', { auth: false })).status, 401);
    const res = await call('GET', '/api/backup');
    assert.strictEqual(res.status, 200);
    assert.match(res.headers['content-disposition'], /attachment; filename="mimikin-backup_[\d_-]+\.zip"/);
    assert.strictEqual(res.raw.subarray(0, 2).toString(), 'PK', 'zip');
});
// Тело multipart/form-data с одним файлом — как его шлёт браузер
const multipart = (field, name, data) => {
    const boundary = `----rpgtest${Date.now()}`;
    const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
        data,
        Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return { body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': body.length } };
};
function upload(urlPath, field, name, data) {
    const { body, headers } = multipart(field, name, data);
    return new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: urlPath, method: 'POST', headers: { ...headers, cookie: `${COOKIE}=${cookie}` } }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                let data = null;
                try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch {}
                resolve({ status: res.statusCode, data });
            });
        });
        req.on('error', reject);
        req.end(body);
    });
}
test('корзина: удалённая игра лежит 30 дней со всеми данными, вернуть можно, если имя свободно', async () => {
    const ID = 'Trash_Game';
    const dir = path.join(root, ID);
    fs.mkdirSync(path.join(dir, 'www'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'www', 'index.html'), 'x');
    await dbService.get().run("INSERT INTO games (id, title, rating, playtime, addedAt, ready) VALUES (?, 'Trash Game', 4, 600, 1, 1)", [ID]);

    const del = await call('DELETE', `/api/games/${ID}`);
    assert.strictEqual(del.status, 200);
    const key = del.data.trashKey;
    assert.match(key, /^\d{13}-Trash_Game$/);
    assert.ok(!fs.existsSync(dir), 'из библиотеки ушла');
    assert.ok(fs.existsSync(path.join(root, '_trash', key, 'game', 'www', 'index.html')), 'а в корзине целая');
    assert.ok(!(await call('GET', '/api/games')).data.some((g) => g.id === ID));
    const listed = (await call('GET', '/api/games/trash')).data.items.find((i) => i.key === key);
    assert.deepStrictEqual([listed.title, listed.playtime, listed.taken], ['Trash Game', 600, false]);

    // Под тем же именем загрузили другую — вернуть нельзя, ни одну не трогаем
    fs.mkdirSync(dir);
    assert.strictEqual((await call('POST', `/api/games/trash/${key}/restore`)).status, 409);
    fs.rmdirSync(dir);

    assert.strictEqual((await call('POST', `/api/games/trash/${key}/restore`)).status, 200);
    assert.ok(fs.existsSync(path.join(dir, 'www', 'index.html')));
    const back = await dbService.get().get('SELECT title, rating, playtime FROM games WHERE id = ?', [ID]);
    assert.deepStrictEqual({ ...back }, { title: 'Trash Game', rating: 4, playtime: 600 });
    assert.ok(!fs.existsSync(path.join(root, '_trash', key)));

    // Стереть навсегда; чужие имена — 404
    const again = (await call('DELETE', `/api/games/${ID}`)).data.trashKey;
    assert.strictEqual((await call('DELETE', '/api/games/trash/..')).status, 404);
    assert.strictEqual((await call('DELETE', '/api/games/trash/123-x')).status, 404);
    assert.strictEqual((await call('DELETE', `/api/games/trash/${again}`)).status, 200);
    assert.ok(!fs.existsSync(path.join(root, '_trash', again)));
});
test('корзина: через 30 дней запись стирается сама, раньше — нет', async () => {
    const { trash } = require('./src/routes/games.js');
    const ID = 'Old_Trash';
    fs.mkdirSync(path.join(root, ID));
    await dbService.get().run("INSERT INTO games (id, title) VALUES (?, 'Old')", [ID]);
    const t0 = Date.now();
    const { key } = await trash.trashGame(ID, t0);
    assert.strictEqual(await trash.purge(t0 + 29 * 864e5), 0);
    assert.ok(fs.existsSync(path.join(root, '_trash', key)));
    assert.strictEqual(await trash.purge(t0 + 31 * 864e5), 1);
    assert.ok(!fs.existsSync(path.join(root, '_trash', key)));
});
test('«На полку»: файлы — в корзину, карточка в списке с пометкой; обложка из папки — копией в _media; «Вернуть» и удаление карточки', async () => {
    const ID = 'Shelf_Game';
    const dir = path.join(root, ID);
    fs.mkdirSync(path.join(dir, 'www'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'www', 'index.html'), 'x');
    fs.writeFileSync(path.join(dir, 'cover.jpg'), 'jpeg');
    await dbService.get().run("INSERT INTO games (id, title, cover, playtime, addedAt, ready) VALUES (?, 'Shelf Game', ?, 900, 1, 1)", [ID, `${ID}/cover.jpg`]);

    assert.strictEqual((await call('POST', '/api/games/Nope_Game/shelf')).status, 404);
    const res = await call('POST', `/api/games/${ID}/shelf`);
    assert.strictEqual(res.status, 200);
    const key = res.data.trashKey;
    assert.ok(!fs.existsSync(dir), 'папки в библиотеке нет');
    assert.ok(fs.existsSync(path.join(root, '_trash', key, 'game', 'www', 'index.html')), 'файлы — в корзине');
    const row = await dbService.get().get('SELECT cover, playtime, shelved_at FROM games WHERE id = ?', [ID]);
    assert.match(row.cover, /^_media\/Shelf_Game\/cover-[0-9a-f]{10}\.jpg$/, 'обложка — уже не из папки игры');
    assert.strictEqual(fs.readFileSync(path.join(root, row.cover), 'utf8'), 'jpeg');
    assert.strictEqual(row.playtime, 900);

    const listed = (await call('GET', '/api/games')).data.find((g) => g.id === ID);
    assert.deepStrictEqual(listed.shelf, { at: row.shelved_at, key, until: row.shelved_at + 30 * 864e5 }, 'в списке — с пометкой и сроком файлов');
    assert.strictEqual((await call('GET', '/api/games')).data.find((g) => g.id === GAME).shelf, null);
    // Второй раз на полку — папки нет
    assert.strictEqual((await call('POST', `/api/games/${ID}/shelf`)).status, 404);

    assert.strictEqual((await call('POST', `/api/games/trash/${key}/restore`)).status, 200);
    assert.ok(fs.existsSync(path.join(dir, 'www', 'index.html')));
    assert.strictEqual((await call('GET', '/api/games')).data.find((g) => g.id === ID).shelf, null, 'вернули — снова игра');

    // Файлы с полки стёрли — карточка остаётся, вернуть её нечем: только «Скачать снова» или свой архив
    const again = (await call('POST', `/api/games/${ID}/shelf`)).data.trashKey;
    assert.strictEqual((await call('DELETE', `/api/games/trash/${again}`)).status, 200);
    assert.strictEqual((await call('GET', '/api/games')).data.find((g) => g.id === ID).shelf.key, '');

    // Удалить карточку с полки можно и без папки и без файлов
    const del = await call('DELETE', `/api/games/${ID}`);
    assert.strictEqual(del.status, 200);
    assert.ok(!(await call('GET', '/api/games')).data.some((g) => g.id === ID));
    assert.deepStrictEqual((await call('GET', '/api/games/trash')).data.items.filter((i) => i.id === ID).map((i) => [i.key, i.shelf]), [[del.data.trashKey, false]]);
    await call('DELETE', `/api/games/trash/${del.data.trashKey}`);
});
test('«Похоже, это … с полки»: новая игра с тем же названием — вопрос в списке; «это она» ставит её файлы на место игры с полки, «нет» помнится', async () => {
    const OLD = 'Lantern_Old_v1';
    const NEW = 'Lantern_Old_v2';
    const NEW2 = 'Lantern_Third';
    const make = (id) => { fs.mkdirSync(path.join(root, id, 'www'), { recursive: true }); fs.writeFileSync(path.join(root, id, 'www', 'index.html'), id); };
    make(OLD);
    await dbService.get().run("INSERT INTO games (id, title, playtime, status, rating, addedAt, ready) VALUES (?, 'Lantern Old', 7200, 'playing', 5, 1, 1)", [OLD]);
    const shelfKey = (await call('POST', `/api/games/${OLD}/shelf`)).data.trashKey;
    // Загрузили заново как новую — та же игра новой версией
    make(NEW);
    await dbService.get().run("INSERT INTO games (id, title, playtime, rating, favorite, addedAt, ready, series) VALUES (?, 'Lantern Old v2', 60, 3, 1, ?, 1, 'none')", [NEW, Date.now() + 1000]);
    await dbService.get().run("INSERT INTO gallery_favorites (game_id, file, kind, at) VALUES (?, 'img/pictures/a.png', 'image', 1)", [NEW]);
    const listed = (await call('GET', '/api/games')).data.find((g) => g.id === NEW);
    assert.deepStrictEqual(listed.shelfMatch, { id: OLD, title: 'Lantern Old', playtime: 7200, why: ['name'] });

    // Свои сейвы у новой — не спрашиваем: перенос смешал бы два прохождения
    fs.mkdirSync(path.join(root, '_saves', NEW), { recursive: true });
    fs.writeFileSync(path.join(root, '_saves', NEW, 'file1.rpgsave'), 'x');
    await require('./src/utils/cache.js').invalidateGamesList();
    assert.strictEqual((await call('GET', '/api/games')).data.find((g) => g.id === NEW).shelfMatch, null);
    assert.strictEqual((await call('POST', `/api/games/${NEW}/shelf-match`, { json: { into: OLD, accept: true } })).status, 409);
    fs.rmSync(path.join(root, '_saves', NEW), { recursive: true });

    // «Это она»: файлы новой — на месте игры с полки; её время, статус и оценка — при ней; прежние файлы с полки — в _old
    const yes = await call('POST', `/api/games/${NEW}/shelf-match`, { json: { into: OLD, accept: true } });
    assert.deepStrictEqual([yes.status, yes.data.id], [200, OLD]);
    assert.strictEqual(fs.readFileSync(path.join(root, OLD, 'www', 'index.html'), 'utf8'), NEW, 'в папке — новая версия');
    assert.ok(!fs.existsSync(path.join(root, NEW)));
    const back = await dbService.get().get('SELECT playtime, status, rating, favorite, shelved_at, series FROM games WHERE id = ?', [OLD]);
    assert.deepStrictEqual({ ...back }, { playtime: 7260, status: 'playing', rating: 5, favorite: 1, shelved_at: 0, series: '' }, 'своя оценка у игры с полки главнее, отметка «избранное» — с новой, а «не серия» другой копии — не переходит');
    assert.deepStrictEqual((await dbService.get().all('SELECT game_id, file FROM gallery_favorites WHERE game_id IN (?, ?)', [OLD, NEW])).map((r) => ({ ...r })),
        [{ game_id: OLD, file: 'img/pictures/a.png' }], 'избранные картинки новой — у неё');
    assert.strictEqual(await dbService.get().get('SELECT id FROM games WHERE id = ?', [NEW]), undefined, 'строки новой нет');
    assert.ok(!fs.existsSync(path.join(root, '_trash', shelfKey)), 'запись с полки ушла из корзины');
    const old = fs.readdirSync(path.join(root, '_old', OLD)).filter((f) => !f.endsWith('.json'));
    assert.strictEqual(fs.readFileSync(path.join(root, '_old', OLD, old[0], 'www', 'index.html'), 'utf8'), OLD, 'прежние файлы — прежней версией');

    // «Нет, это другая»: больше не спрашиваем
    await call('POST', `/api/games/${OLD}/shelf`);
    make(NEW2);
    await dbService.get().run("INSERT INTO games (id, title, addedAt, ready) VALUES (?, 'Lantern Old', ?, 1)", [NEW2, Date.now() + 1000]);
    assert.strictEqual((await call('GET', '/api/games')).data.find((g) => g.id === NEW2).shelfMatch.id, OLD);
    assert.strictEqual((await call('POST', `/api/games/${NEW2}/shelf-match`, { json: { into: OLD } }).then((r) => r.status)), 200);
    assert.strictEqual((await call('GET', '/api/games')).data.find((g) => g.id === NEW2).shelfMatch, null);
    assert.strictEqual((await call('POST', `/api/games/${NEW2}/shelf-match`, { json: { into: 'Nope' } })).status, 404);

    for (const id of [OLD, NEW2]) {
        const del = await call('DELETE', `/api/games/${id}`);
        await call('DELETE', `/api/games/trash/${del.data.trashKey}`);
    }
    fs.rmSync(path.join(root, '_old', OLD), { recursive: true, force: true });
    await dbService.get().run('DELETE FROM gallery_favorites WHERE game_id = ?', [OLD]);
});
test('восстановление из копии: данные игр и сейвы — из копии, нынешние — в корзину и историю, вход прежний', { skip: !hasSevenZip() && 'нет 7zz' }, async () => {
    const db = dbService.get();
    const slot = path.join(root, '_saves', GAME, `${encodeURIComponent('RPG File1')}.json`);
    fs.mkdirSync(path.dirname(slot), { recursive: true });
    const playedBefore = (await db.get('SELECT playtime FROM games WHERE id = ?', [GAME])).playtime;
    await db.run("UPDATE games SET rating = 2, status = 'playing', playtime = 1000 WHERE id = ?", [GAME]);
    fs.writeFileSync(slot, 'A');
    await db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('restore_probe', 'old')");
    // Счётчик перевода за месяц и параметр из «Настроек» — как были в день копии
    await db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('tl_used_microsoft_2026-11', '100000'), ('tl_usedXkeep', 'old'), "
        + "('tl_used_google_2026-11', '400000'), ('tl_usd_llm_2026-11', '0.5'), ('tl_exhausted_google_2026-11', '1')");
    const { option } = require('./src/utils/options.js');
    const askEnv = process.env.ASK_PEOPLE;
    delete process.env.ASK_PEOPLE;
    assert.strictEqual((await call('POST', '/api/settings/options', { json: { name: 'ask_people', value: true } })).status, 200);
    await db.run("INSERT INTO play_days VALUES ('owner', ?, '2026-01-01', 60), ('owner', ?, '2026-01-02', 70), ('owner', 'Ghost_Days', '2026-01-01', 5)", [GAME, GAME]);
    const backup = await call('GET', '/api/backup');
    assert.strictEqual(backup.status, 200);
    await db.run("DELETE FROM play_days WHERE day = '2026-01-01'");
    await db.run("UPDATE play_days SET seconds = 99 WHERE day = '2026-01-02'");

    // После копии всё поменялось
    await db.run("UPDATE games SET rating = 5, status = 'completed', playtime = 1500 WHERE id = ?", [GAME]);
    fs.writeFileSync(slot, 'B');
    await db.run("UPDATE settings SET value = 'new' WHERE key = 'restore_probe'");
    await db.run("UPDATE settings SET value = '1950000' WHERE key = 'tl_used_microsoft_2026-11'");
    await db.run("UPDATE settings SET value = 'new' WHERE key = 'tl_usedXkeep'");
    // Как на новой установке: счётчика Google и отметки «лимит кончился» нет вовсе; $ нейросети — меньше, чем в копии
    await db.run("DELETE FROM settings WHERE key IN ('tl_used_google_2026-11', 'tl_exhausted_google_2026-11')");
    await db.run("UPDATE settings SET value = '0.25' WHERE key = 'tl_usd_llm_2026-11'");
    assert.strictEqual((await call('POST', '/api/settings/options', { json: { name: 'ask_people', value: false } })).status, 200);
    assert.strictEqual(option('ask_people'), false);
    const passBefore = (await db.get("SELECT value FROM settings WHERE key = 'admin_pass'")).value;

    assert.strictEqual((await upload('/api/backup/restore', 'backup', 'junk.zip', Buffer.from('not a zip'))).status, 400);
    const res = await upload('/api/backup/restore', 'backup', 'copy.zip', backup.raw);
    assert.strictEqual(res.status, 200, JSON.stringify(res.data));
    assert.ok(res.data.games >= 1);
    assert.ok(res.data.saves >= 1);

    assert.deepStrictEqual({ ...(await db.get('SELECT rating, status FROM games WHERE id = ?', [GAME])) }, { rating: 2, status: 'playing' });
    assert.strictEqual(fs.readFileSync(slot, 'utf8'), 'A');
    const hist = fs.readdirSync(path.join(root, '_saves', '.history', GAME, encodeURIComponent('RPG File1')));
    assert.ok(hist.some((f) => /-import\.json$/.test(f)), 'сейв «B» — в истории');
    assert.strictEqual((await db.get("SELECT value FROM settings WHERE key = 'restore_probe'")).value, 'old');
    // Счётчики самого сервера из копии не берутся: израсходованное за месяц не «возвращается»; похожий ключ — обычная настройка
    assert.strictEqual((await db.get("SELECT value FROM settings WHERE key = 'tl_used_microsoft_2026-11'")).value, '1950000');
    assert.strictEqual((await db.get("SELECT value FROM settings WHERE key = 'tl_usedXkeep'")).value, 'old');
    // Переезд: счётчика на сервере нет или он меньше — берётся из копии, иначе месяц начался бы с нуля; отметки службы — нет
    assert.strictEqual((await db.get("SELECT value FROM settings WHERE key = 'tl_used_google_2026-11'"))?.value, '400000');
    assert.strictEqual((await db.get("SELECT value FROM settings WHERE key = 'tl_usd_llm_2026-11'")).value, '0.5');
    assert.strictEqual(await db.get("SELECT value FROM settings WHERE key = 'tl_exhausted_google_2026-11'"), undefined);
    // Параметр из копии действует сразу, а не после перезапуска сервера
    assert.strictEqual(option('ask_people'), true);
    assert.strictEqual((await call('GET', '/api/settings')).data.options.ask_people.value, true);
    await call('POST', '/api/settings/options', { json: { name: 'ask_people', value: null } });
    await db.run("DELETE FROM settings WHERE key IN ('tl_used_microsoft_2026-11', 'tl_usedXkeep', 'tl_used_google_2026-11', 'tl_usd_llm_2026-11')");
    if (askEnv !== undefined) process.env.ASK_PEOPLE = askEnv;
    assert.deepStrictEqual((await db.all("SELECT game_id, day, seconds FROM play_days WHERE day LIKE '2026-01-%' ORDER BY day")).map((r) => ({ ...r })),
        [{ game_id: GAME, day: '2026-01-01', seconds: 60 }, { game_id: GAME, day: '2026-01-02', seconds: 99 }], 'дни из копии вернулись, своя строка осталась, игры без строки нет');
    await db.run("DELETE FROM play_days WHERE day LIKE '2026-01-%'");
    assert.strictEqual((await db.get('SELECT playtime FROM games WHERE id = ?', [GAME])).playtime, 1500, 'время не откатилось: иначе те же часы записались бы в день ещё раз');
    await db.run('UPDATE games SET playtime = ? WHERE id = ?', [playedBefore, GAME]);
    assert.strictEqual((await db.get("SELECT value FROM settings WHERE key = 'admin_pass'")).value, passBefore, 'пароль — нынешний');
    assert.strictEqual((await call('GET', '/api/games')).status, 200, 'вход — прежний');
    assert.ok(fs.existsSync(path.join(root, '_trash', res.data.keptKey, path.basename(fs.readdirSync(path.join(root, '_trash', res.data.keptKey)).find((f) => f.endsWith('.db'))))), 'прежняя база — в корзине');
});
test('восстановление из копии: перевод и картинки возвращаются, новое на сервере и своё остаются, чужие игры и секреты — нет', { skip: !hasSevenZip() && 'нет 7zz' }, async () => {
    const db = dbService.get();
    const { SECRETS } = require('./src/utils/secrets.js');
    const { unpackBackup, PRIVATE_SETTINGS } = require('./src/routes/backup.js');
    const { open } = require('sqlite');
    const sqlite3 = require('sqlite3');
    const translate = require('./src/services/translate.js');
    const GHOST = 'Ghost_Game';
    const line = (src, text, origin, at) => db.run('INSERT OR REPLACE INTO translations (src, lang, text, engine, origin, at) VALUES (?, \'ru\', ?, \'deepl\', ?, ?)', [src, text, origin, at]);
    const text = async (src) => (await db.get('SELECT text FROM translations WHERE src = ? AND lang = \'ru\'', [src]))?.text;
    const KEPT = '[{"src":"a","checked":true}]';
    const key = SECRETS.deepl.setting;
    await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, 'enc1:probe']);

    await line('rt back', 'из копии', 'machine', 100);
    await line('rt newer here', 'копия', 'machine', 100);
    await line('rt newer there', 'копия новее', 'machine', 300);
    await line('rt own there', 'своё из копии', 'import', 100);
    await line('rt own here', 'машинное из копии', 'machine', 900);
    await line('rt failed', '', 'failed', 100);
    await line('rt failed here', 'нашлось в копии', 'machine', 100);
    await db.run("INSERT INTO game_translation (id, lang, state, done, total, at) VALUES (?, 'ru', 'running', 5, 10, 100), (?, 'ru', 'done', 1, 1, 100)", [GAME, GHOST]);
    // Слова игры: «для всех игр» (game = '') не привязано к игре, правка человека главнее закреплённого при любой дате, чужая игра не возвращается
    const term = (game, src, text, origin, at) => db.run("INSERT OR REPLACE INTO terms (game, lang, src, text, kind, origin, at) VALUES (?, 'ru', ?, ?, 'name', ?, ?)", [game, src, text, origin, at]);
    const termText = async (game, src) => (await db.get("SELECT text FROM terms WHERE game = ? AND lang = 'ru' AND src = ?", [game, src]))?.text;
    await term('', 'rt все игры', 'для всех из копии', 'user', 100);
    await term(GAME, 'rt auto', 'закреплено в копии', 'auto', 100);
    await term(GAME, 'rt user', 'правка из копии', 'user', 100);
    await term(GHOST, 'rt ghost', 'чужая игра', 'auto', 100);
    await db.run("INSERT INTO picture_text (sha1, version, labels, at) VALUES ('rt1', 1, '[{\"src\":\"x\"}]', 100), ('rt2', 1, ?, 100), ('rt3', 1, '[]', 100)", [KEPT]);
    await db.run('INSERT INTO picture_patches (hash, png) VALUES (?, ?)', ['rtpatch', PNG]);
    await db.run("INSERT INTO game_pictures (game_id, key, rel, sha1, size, mtime, kind) VALUES (?, 'img/a', 'img/a.png', 'rt1', 1, 1, 'ui'), (?, 'img/a', 'img/a.png', 'rt1', 1, 1, 'ui')", [GAME, GHOST]);
    await db.run("INSERT INTO picture_jobs (game_id, state, at) VALUES (?, 'queued', 100), (?, 'done', 100)", [GAME, GHOST]);
    await db.run("INSERT INTO gallery_favorites (game_id, file, kind, at) VALUES (?, 'rt.png', 'image', 100), (?, 'rt.png', 'image', 100)", [GAME, GHOST]);
    // Вид героини в сценах (services/lookPick.js): выбор владельца
    const look = (user, setting, value, at) => db.run('INSERT OR REPLACE INTO gallery_looks (user_id, game_id, setting, value, at) VALUES (?, ?, ?, ?, ?)', [user, GAME, setting, value, at]);
    for (const [user, setting] of [['owner', 'v5'], ['owner', 's7'], ['u-gone', 'v5']]) await look(user, setting, '1', 100);

    const backup = await call('GET', '/api/backup');
    assert.strictEqual(backup.status, 200);
    // В самом файле копии — перевод есть, ключей нет
    const dir = fs.mkdtempSync(path.join(root, '_tmp_rt'));
    fs.writeFileSync(path.join(dir, 'copy.zip'), backup.raw);
    const unpacked = await unpackBackup(path.join(dir, 'copy.zip'), path.join(dir, 'out'));
    const inside = await open({ filename: path.join(unpacked, 'library.db'), driver: sqlite3.Database });
    assert.strictEqual((await inside.get("SELECT text FROM translations WHERE src = 'rt back'")).text, 'из копии');
    const left = await inside.all(`SELECT key FROM settings WHERE key IN (${PRIVATE_SETTINGS.map(() => '?').join(', ')})`, PRIVATE_SETTINGS);
    assert.deepStrictEqual(left, [], 'ни входа, ни ключей');
    await inside.close();
    fs.rmSync(dir, { recursive: true, force: true });

    // После копии: что-то пропало, что-то поменялось
    await db.run("DELETE FROM translations WHERE src IN ('rt back', 'rt failed')");
    await line('rt newer here', 'свежее', 'machine', 200);
    await line('rt newer there', 'старое', 'machine', 200);
    await line('rt own there', 'машинное новее', 'machine', 500);
    await line('rt own here', 'своё старее', 'import', 100);
    await line('rt failed here', '', 'failed', 500);
    await db.run('DELETE FROM game_translation WHERE id IN (?, ?)', [GAME, GHOST]);
    await db.run("DELETE FROM terms WHERE src LIKE 'rt %'");
    await term(GAME, 'rt auto', 'закреплено позже', 'auto', 500);
    await term(GAME, 'rt user', 'закреплено новее', 'auto', 500);
    await db.run("DELETE FROM picture_text WHERE sha1 = 'rt1'");
    await db.run("UPDATE picture_text SET labels = '[]', at = 500 WHERE sha1 = 'rt2'");
    await db.run("UPDATE picture_text SET labels = '[{\"src\":\"mine\"}]', at = 500 WHERE sha1 = 'rt3'");
    await db.run("DELETE FROM picture_patches WHERE hash = 'rtpatch'");
    await db.run('DELETE FROM game_pictures WHERE game_id = ?', [GHOST]);
    await db.run("UPDATE game_pictures SET sha1 = 'now' WHERE game_id = ? AND key = 'img/a'", [GAME]);
    await db.run('DELETE FROM picture_jobs WHERE game_id IN (?, ?)', [GAME, GHOST]);
    await db.run('DELETE FROM gallery_favorites WHERE game_id IN (?, ?)', [GAME, GHOST]);
    await db.run('DELETE FROM gallery_looks');
    await look('owner', 's7', '0', 500);
    await db.run('UPDATE settings SET value = ? WHERE key = ?', ['enc1:now', key]);
    const version = translate.version;

    const res = await upload('/api/backup/restore', 'backup', 'copy.zip', backup.raw);
    assert.strictEqual(res.status, 200, JSON.stringify(res.data));

    assert.strictEqual(await text('rt back'), 'из копии');
    assert.strictEqual(await text('rt newer here'), 'свежее', 'своя строка новее копии');
    assert.strictEqual(await text('rt newer there'), 'копия новее', 'в копии новее');
    assert.strictEqual(await text('rt own there'), 'своё из копии', 'своё из копии главнее машинного при любой дате');
    assert.strictEqual(await text('rt own here'), 'своё старее', 'машинное из копии своё не заменяет');
    assert.strictEqual(await text('rt failed'), undefined, 'отметка «не вышло» — не работа');
    assert.strictEqual(await text('rt failed here'), 'нашлось в копии', 'настоящий перевод вместо своей отметки «не вышло»');
    assert.ok(translate.version > version, 'словари в памяти перечитаются');
    assert.strictEqual(await termText('', 'rt все игры'), 'для всех из копии', 'слово «для всех игр» вернулось, хотя игры у него нет');
    assert.strictEqual(await termText(GAME, 'rt auto'), 'закреплено позже', 'закреплённое новее копии остаётся');
    assert.strictEqual(await termText(GAME, 'rt user'), 'правка из копии', 'правка человека главнее закреплённого при любой дате');
    assert.strictEqual(await termText(GHOST, 'rt ghost'), undefined, 'слов игры, которой нет, не возвращаем');

    const tr = await db.all('SELECT id, state, done FROM game_translation WHERE id IN (?, ?)', [GAME, GHOST]);
    assert.deepStrictEqual(tr.map((r) => ({ ...r })), [{ id: GAME, state: 'paused', done: 5 }], 'задача из копии — на паузе, игры без строки в библиотеке нет');
    assert.deepStrictEqual((await db.all('SELECT game_id, state FROM picture_jobs WHERE game_id IN (?, ?)', [GAME, GHOST])).map((r) => ({ ...r })), [{ game_id: GAME, state: 'paused' }]);
    assert.deepStrictEqual((await db.all('SELECT game_id, sha1 FROM game_pictures WHERE game_id IN (?, ?)', [GAME, GHOST])).map((r) => ({ ...r })), [{ game_id: GAME, sha1: 'now' }], 'строка про файл в папке — своя');
    assert.deepStrictEqual((await db.all("SELECT game_id FROM gallery_favorites WHERE file = 'rt.png'")).map((r) => r.game_id), [GAME]);
    assert.deepStrictEqual((await db.all('SELECT user_id, setting, value FROM gallery_looks ORDER BY setting')).map((r) => Object.values(r).join()), ['owner,s7,0', 'owner,v5,1'], 'выбор вернулся, свежий остался, неизвестного человека нет');
    assert.strictEqual((await db.get("SELECT labels FROM picture_text WHERE sha1 = 'rt1'")).labels, '[{"src":"x"}]');
    assert.strictEqual((await db.get("SELECT labels FROM picture_text WHERE sha1 = 'rt2'")).labels, KEPT, 'правка из копии главнее машинного разбора');
    assert.strictEqual((await db.get("SELECT labels FROM picture_text WHERE sha1 = 'rt3'")).labels, '[{"src":"mine"}]', 'разбор новее копии');
    assert.ok((await db.get("SELECT png FROM picture_patches WHERE hash = 'rtpatch'")).png.equals(PNG));
    assert.strictEqual((await db.get('SELECT value FROM settings WHERE key = ?', [key])).value, 'enc1:now', 'ключ — нынешний');

    await db.run("DELETE FROM translations WHERE src LIKE 'rt %'");
    await db.run("DELETE FROM terms WHERE src LIKE 'rt %'");
    await db.run('DELETE FROM game_translation WHERE id = ?', [GAME]);
    await db.run("DELETE FROM picture_text WHERE sha1 LIKE 'rt%'");
    await db.run("DELETE FROM picture_patches WHERE hash = 'rtpatch'");
    await db.run('DELETE FROM game_pictures WHERE game_id = ?', [GAME]);
    await db.run('DELETE FROM picture_jobs WHERE game_id = ?', [GAME]);
    await db.run("DELETE FROM gallery_favorites WHERE file = 'rt.png'");
    await db.run('DELETE FROM gallery_looks');
    await db.run('DELETE FROM settings WHERE key = ?', [key]);
});
test('переезд: игра без папки встаёт на полку со всем своим; загруженный архив и возвращённая папка становятся на её место, сейвы остаются', { skip: !hasSevenZip() && 'нет 7zz' }, async (t) => {
    const db = dbService.get();
    t.mock.method(require('./src/services/scraper.js'), 'requestScrape', async () => 0);
    const ARCHIVED = 'Moved_Lantern_v1';
    const DROPPED = 'Moved_Harbor_v1';
    const EARLY = 'Harbor_Uploaded_Early';
    const cardOf = async (id) => {
        await require('./src/utils/cache.js').invalidateGamesList();
        return (await call('GET', '/api/games')).data.find((g) => g.id === id);
    };
    const saveOf = (id) => path.join(root, '_saves', id, `${encodeURIComponent('RPG File1')}.json`);
    const markOf = (id) => path.join(root, '_saves', '.marks', id, 'moment.json');
    for (const id of [ARCHIVED, DROPPED]) {
        fs.mkdirSync(path.join(root, id, 'www'), { recursive: true });
        fs.writeFileSync(path.join(root, id, 'www', 'index.html'), 'x');
        fs.mkdirSync(path.dirname(saveOf(id)), { recursive: true });
        fs.writeFileSync(saveOf(id), `save of ${id}`);
        fs.mkdirSync(path.dirname(markOf(id)), { recursive: true });
        fs.writeFileSync(markOf(id), `moment of ${id}`);
    }
    fs.mkdirSync(path.join(root, '_media', ARCHIVED), { recursive: true });
    fs.writeFileSync(path.join(root, '_media', ARCHIVED, 'cover-aaaaaaaaaa.png'), PNG);
    fs.writeFileSync(path.join(root, '_media', ARCHIVED, 'shot.png'), PNG);
    await db.run(`INSERT INTO games (id, title, cover, screens, playtime, status, notes, lists, rating, addedAt, ready, scraped, size, meta_status)
        VALUES (?, 'Moved Lantern', ?, ?, 7200, 'playing', 'у моста', '["Потом"]', 4, 1, 1, 1, 5000, 'ok')`,
    [ARCHIVED, `_media/${ARCHIVED}/cover-aaaaaaaaaa.png`, JSON.stringify([`_media/${ARCHIVED}/shot.png`])]);
    await db.run(`INSERT INTO games (id, title, cover, playtime, addedAt, ready, scraped, meta_status) VALUES (?, 'Moved Harbor', ?, 600, 1, 1, 1, 'ok')`, [DROPPED, `${DROPPED}/cover.jpg`]);

    const backup = await call('GET', '/api/backup');
    assert.strictEqual(backup.status, 200);
    // Время в архиве — с точностью до двух секунд: загруженная после копии должна быть точно позже
    await new Promise((resolve) => setTimeout(resolve, 2100));

    // Новая установка: ни папок, ни _media, ни сейвов этих игр. Одну игру успели загрузить ещё до восстановления
    for (const id of [ARCHIVED, DROPPED]) {
        fs.rmSync(path.join(root, id), { recursive: true, force: true });
        fs.rmSync(path.join(root, '_saves', id), { recursive: true, force: true });
        fs.rmSync(path.join(root, '_saves', '.marks', id), { recursive: true, force: true });
        fs.rmSync(path.join(root, '_media', id), { recursive: true, force: true });
        await db.run('DELETE FROM games WHERE id = ?', [id]);
    }
    fs.mkdirSync(path.join(root, EARLY, 'www'), { recursive: true });
    await db.run("INSERT INTO games (id, title, addedAt, ready) VALUES (?, 'Moved Harbor', ?, 1)", [EARLY, Date.now()]);

    const res = await upload('/api/backup/restore', 'backup', 'copy.zip', backup.raw);
    assert.strictEqual(res.status, 200, JSON.stringify(res.data));
    assert.ok(res.data.shelved.includes(ARCHIVED) && res.data.shelved.includes(DROPPED), 'итог называет игры на полке');
    assert.ok(res.data.games >= 1, 'и считает вернувшиеся с файлами');

    const card = await cardOf(ARCHIVED);
    assert.ok(card.shelf.at > 0 && card.shelf.at <= Date.now());
    assert.strictEqual(card.shelf.key, '', 'файлов в корзине нет');
    // Обложка из _media едет в копии и возвращается файлом; снимок игры (shot.png) — нет, и его адрес не остаётся мёртвым
    assert.strictEqual(card.cover, `_media/${ARCHIVED}/cover-aaaaaaaaaa.png`, 'обложка вернулась из копии');
    assert.ok(fs.existsSync(path.join(root, '_media', ARCHIVED, 'cover-aaaaaaaaaa.png')));
    assert.deepStrictEqual(card.screens, []);
    assert.deepStrictEqual([card.playtime, card.status, card.notes, card.lists, card.rating, card.size], [7200, 'playing', 'у моста', ['Потом'], 4, 5000]);
    assert.strictEqual(fs.readFileSync(saveOf(ARCHIVED), 'utf8'), `save of ${ARCHIVED}`, 'сейвы — при карточке');
    assert.strictEqual(fs.readFileSync(markOf(ARCHIVED), 'utf8'), `moment of ${ARCHIVED}`, 'моменты — при карточке');
    assert.strictEqual((await cardOf(EARLY)).shelfMatch.id, DROPPED, 'загруженная до восстановления, но после копии, — тоже спрашивает');
    await db.run('DELETE FROM games WHERE id = ?', [EARLY]);
    fs.rmSync(path.join(root, EARLY), { recursive: true, force: true });

    // Настоящая загрузка архива с тем же именем: имя занято карточкой — новая папка рядом, и окно игры спрашивает «это она?»
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-move-'));
    fs.mkdirSync(path.join(dir, 'data'));
    fs.writeFileSync(path.join(dir, 'index.html'), 'new');
    fs.writeFileSync(path.join(dir, 'cover.jpg'), 'jpeg');
    fs.writeFileSync(path.join(dir, 'data', 'System.json'), JSON.stringify({ gameTitle: 'Moved Lantern' }));
    const zip = path.join(os.tmpdir(), `${path.basename(dir)}.zip`);
    require('child_process').execFileSync('7zz', ['a', '-tzip', '-bso0', '-bsp0', zip, './*'], { cwd: dir });
    const data = fs.readFileSync(zip);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(zip, { force: true });
    const started = await call('POST', '/api/games/upload/start', { json: { name: `${ARCHIVED}.zip`, size: data.length, fingerprint: 'moved1' } });
    assert.strictEqual(started.status, 200, JSON.stringify(started.data));
    assert.strictEqual((await call('POST', `/api/games/upload/chunk?id=${started.data.id}&offset=0`, { raw: data })).status, 200);
    let state = {};
    for (let i = 0; i < 200 && !['done', 'error'].includes(state.state); i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        state = (await call('GET', `/api/games/upload/status?id=${started.data.id}`)).data;
    }
    assert.strictEqual(state.state, 'done', JSON.stringify(state));
    const uploaded = state.folder;
    assert.notStrictEqual(uploaded, ARCHIVED, 'имя карточки занято');
    assert.strictEqual((await cardOf(uploaded)).shelfMatch.id, ARCHIVED);

    const yes = await call('POST', `/api/games/${encodeURIComponent(uploaded)}/shelf-match`, { json: { into: ARCHIVED, accept: true } });
    assert.deepStrictEqual([yes.status, yes.data.id], [200, ARCHIVED]);
    const back = await cardOf(ARCHIVED);
    assert.strictEqual(back.shelf, null, 'снова игра');
    assert.strictEqual(fs.readFileSync(path.join(root, ARCHIVED, 'index.html'), 'utf8'), 'new');
    assert.deepStrictEqual([back.playtime, back.status, back.notes, back.lists], [7200, 'playing', 'у моста', ['Потом']]);
    // Обложка вернулась ещё из копии (файл лежал в _media), и новая папка её не меняет
    assert.strictEqual(back.cover, `_media/${ARCHIVED}/cover-aaaaaaaaaa.png`, 'обложка — из копии, как была');
    assert.strictEqual(fs.readFileSync(saveOf(ARCHIVED), 'utf8'), `save of ${ARCHIVED}`, 'сейвы остались');
    assert.strictEqual(fs.readFileSync(markOf(ARCHIVED), 'utf8'), `moment of ${ARCHIVED}`, 'моменты остались');

    // Папку положили руками под тем же именем (вотчер зовёт addGameToDB) — карточка становится игрой
    fs.mkdirSync(path.join(root, DROPPED, 'www'), { recursive: true });
    fs.writeFileSync(path.join(root, DROPPED, 'cover.jpg'), 'jpeg');
    await dbService.addGameToDB(DROPPED, path.join(root, DROPPED), { copying: true });
    const dropped = await cardOf(DROPPED);
    assert.deepStrictEqual([dropped.shelf, dropped.cover, dropped.playtime], [null, `${DROPPED}/cover.jpg`, 600]);
    assert.strictEqual(fs.readFileSync(saveOf(DROPPED), 'utf8'), `save of ${DROPPED}`);

    for (const id of [ARCHIVED, DROPPED]) {
        const del = await call('DELETE', `/api/games/${id}`);
        await call('DELETE', `/api/games/trash/${del.data.trashKey}`);
        fs.rmSync(path.join(root, '_saves', id), { recursive: true, force: true });
        fs.rmSync(path.join(root, '_saves', '.marks', id), { recursive: true, force: true });
    }
});
test('восстановление из копии: имя игры, которое не годится для папки, в библиотеку не попадает', { skip: !hasSevenZip() && 'нет 7zz' }, async () => {
    const { restoreBackup } = require('./src/routes/backup.js');
    const { trash } = require('./src/routes/games.js');
    const { open } = require('sqlite');
    const sqlite3 = require('sqlite3');
    const dir = fs.mkdtempSync(path.join(root, '_tmp_bad'));
    const db = await open({ filename: path.join(dir, 'library.db'), driver: sqlite3.Database });
    await db.exec("CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE wishlist (key TEXT PRIMARY KEY)");
    await db.run("INSERT INTO games VALUES ('../../outside', 'x'), ('_media', 'x'), ('.hidden', 'x'), ('Old_Copy_Game', 'Old')");
    await db.close();
    const res = await restoreBackup(dir, { trash, store: {} });
    assert.deepStrictEqual(res.shelved, ['Old_Copy_Game'], 'копия старой версии без новых таблиц и столбцов тоже читается');
    for (const id of ['../../outside', '_media', '.hidden']) assert.strictEqual(await dbService.get().get('SELECT id FROM games WHERE id = ?', [id]), undefined);
    await dbService.get().run("DELETE FROM games WHERE id = 'Old_Copy_Game'");
    fs.rmSync(dir, { recursive: true, force: true });
});
test('копии в ревизии: архив узнаётся как новая версия; план, склейка с сейвами, «Не дубликат» — и он переживает восстановление из копии', async () => {
    const make = (id) => { fs.mkdirSync(path.join(root, id, 'www'), { recursive: true }); fs.writeFileSync(path.join(root, id, 'www', 'index.html'), id); };
    const add = (id, playtime) => dbService.get().run("INSERT INTO games (id, title, playtime, addedAt, ready) VALUES (?, 'Copper Bell', ?, 1, 1)", [id, playtime]);
    const [V1, V2] = ['Copper_Bell_v1', 'Copper_Bell_v2'];
    for (const id of [V1, V2]) make(id);
    await add(V1, 60);
    await add(V2, 120);
    fs.mkdirSync(path.join(root, '_saves', V1), { recursive: true });
    fs.writeFileSync(path.join(root, '_saves', V1, 'RPG%20File1.json'), 'мой сейв');

    const match = await call('POST', '/api/games/upload-match', { json: { name: 'Copper_Bell_v3.zip' } });
    assert.deepStrictEqual([match.status, match.data.match?.title, match.data.match?.why], [200, 'Copper Bell', 'name']);
    assert.strictEqual((await call('POST', '/api/games/upload-match', { json: { name: 'Copper_Bell_2_v1.zip' } })).data.match, null, 'другая часть серии');

    const pairOf = async () => (await call('GET', '/api/games/audit')).data.duplicates.flatMap((g) => g.pairs).find((p) => p.games.some((x) => x.id === V1));
    assert.deepStrictEqual((await pairOf()).why, ['name']);
    const plan = await call('GET', `/api/games/duplicates/plan?a=${V1}&b=${V2}`);
    assert.deepStrictEqual([plan.status, plan.data.plans[V2].saves, plan.data.plans[V2].playtime], [200, 'move', 180]);

    // «Не дубликат» держится, а восстановление из копии его не теряет — и приносит ответ из копии
    assert.strictEqual((await call('POST', '/api/games/duplicates/dismiss', { json: { a: V2, b: V1 } })).status, 200);
    assert.strictEqual(await pairOf(), undefined);
    const { restoreBackup } = require('./src/routes/backup.js');
    const { trash } = require('./src/routes/games.js');
    const dir = fs.mkdtempSync(path.join(root, '_tmp_copies'));
    // Серия из копии возвращается той, что была в копии
    assert.strictEqual((await call('POST', `/api/games/${V1}/series`, { json: { series: 'Copper Saga' } })).status, 200);
    await dbService.get().run('VACUUM INTO ?', [path.join(dir, 'library.db')]);
    assert.strictEqual((await call('POST', `/api/games/${V1}/series`, { json: { series: 'none' } })).status, 200);
    await dbService.get().run('DELETE FROM not_duplicates WHERE a = ?', [V1]);
    assert.ok(await pairOf(), 'ответа нет — пара снова видна');
    await restoreBackup(dir, { trash, store: {} });
    fs.rmSync(dir, { recursive: true, force: true });
    assert.strictEqual(await pairOf(), undefined, 'ответ вернулся из копии');
    assert.strictEqual((await dbService.get().get('SELECT series FROM games WHERE id = ?', [V1])).series, 'Copper Saga');
    await dbService.get().run('DELETE FROM not_duplicates WHERE a = ?', [V1]);

    assert.strictEqual((await call('POST', '/api/games/duplicates/merge', { json: { keep: V2, drop: 'Copper_Nope' } })).status, 404);
    const done = await call('POST', '/api/games/duplicates/merge', { json: { keep: V2, drop: V1 } });
    assert.deepStrictEqual([done.status, done.data.saves], [200, 'move']);
    assert.strictEqual(fs.readFileSync(path.join(root, '_saves', V2, 'RPG%20File1.json'), 'utf8'), 'мой сейв');
    const list = (await call('GET', '/api/games')).data;
    assert.strictEqual(list.find((g) => g.id === V2).playtime, 180, 'список игр — уже новый');
    assert.strictEqual(list.find((g) => g.id === V2).series, 'Copper Saga', 'у оставшейся серии не было: она берёт серию второй копии');
    assert.strictEqual(list.find((g) => g.id === V1), undefined);
    assert.strictEqual(fs.existsSync(path.join(root, V1)), false);

    await call('DELETE', `/api/games/trash/${done.data.trashKey}`);
    const del = await call('DELETE', `/api/games/${V2}`);
    await call('DELETE', `/api/games/trash/${del.data.trashKey}`);
    fs.rmSync(path.join(root, '_saves', V2), { recursive: true, force: true });
});
test('выход без входа ничего не меняет: чужой не выведет владельца', async () => {
    assert.strictEqual((await call('POST', '/api/logout', { auth: false })).status, 401);
    assert.strictEqual((await call('GET', '/api/games')).status, 200, 'кука владельца работает');
});
test('выход закрывает только это устройство: другое остаётся во входе, адрес файлов игры прежний', async () => {
    const phone = cookieFrom(await login()).value;
    const asPhone = (method, url) => call(method, url, { headers: { cookie: `${COOKIE}=${phone}` }, auth: false });
    const before = (await call('POST', `/api/play/${GAME}`)).data;
    const out = await call('POST', '/api/logout');
    assert.deepStrictEqual(out.data, { success: true });
    assert.strictEqual((await call('GET', '/api/games')).status, 401, 'кука этого устройства');
    assert.strictEqual((await asPhone('GET', '/api/games')).status, 200, 'телефон остался во входе');
    const again = await login();
    assert.strictEqual(again.status, 200);
    const fresh = cookieFrom(again).value;
    assert.ok(fresh !== cookie && fresh !== phone);
    cookie = fresh;
    assert.strictEqual((await call('GET', '/api/games')).status, 200);
    // Ключи записи у входов разные, адрес файлов один: год в кэше браузера не пропадает от выхода
    const after = (await call('POST', `/api/play/${GAME}`)).data;
    const onPhone = (await asPhone('POST', `/api/play/${GAME}`)).data;
    assert.strictEqual(after.path, before.path);
    assert.strictEqual(onPhone.path, before.path);
    assert.match(before.session, /^[0-9a-f]{48}$/);
    assert.notStrictEqual(after.session, before.session);
    assert.notStrictEqual(onPhone.session, after.session);
    // Выход стёр только свою строку
    const rows = await dbService.get().all("SELECT id FROM sessions WHERE user_id = 'owner'");
    assert.ok(rows.some((r) => after.session.startsWith(r.id)) && !rows.some((r) => before.session.startsWith(r.id)));
    await asPhone('POST', '/api/logout');
});
test('вход продлевается при использовании: кука переставляется один раз, выход и отзыв работают как прежде', async () => {
    const dev = cookieFrom(await login()).value;
    const asDev = (method, url) => call(method, url, { headers: { cookie: `${COOKIE}=${dev}` }, auth: false });
    const db = dbService.get();
    const row = async () => db.get('SELECT id, created_at AS c, expires_at AS e FROM sessions WHERE token_hash = ?', [require('crypto').createHash('sha256').update(dev).digest('hex')]);
    // Свежий вход: продлевать рано, куку не трогаем
    assert.ok(!(await asDev('GET', '/api/games')).headers['set-cookie'], 'свежий вход — без Set-Cookie');
    // Вход прожил двое суток: срок короче полного на 2 дня
    const old = await row();
    await db.run('UPDATE sessions SET created_at = ?, expires_at = ? WHERE id = ?', [old.c - 2 * 86400e3, old.e - 2 * 86400e3, old.id]);
    const first = await asDev('GET', '/api/games');
    assert.strictEqual(first.status, 200);
    const set = [].concat(first.headers['set-cookie'] || []).find((c) => c.startsWith(`${COOKIE}=${dev}`));
    assert.ok(set, 'кука переставлена с тем же значением');
    const maxAge = Number(/Max-Age=(\d+)/i.exec(set)?.[1]);
    assert.ok(maxAge > 29 * 86400 && maxAge <= 30 * 86400, `Max-Age около 30 дней, а не ${maxAge}`);
    assert.ok((await row()).e - Date.now() > 29 * 86400e3, 'срок в базе продлён');
    assert.ok(!(await asDev('GET', '/api/games')).headers['set-cookie'], 'второй запрос в тот же день — без куки');
    // Выход после продления стирает только это устройство
    assert.strictEqual((await asDev('POST', '/api/logout')).status, 200);
    assert.strictEqual((await asDev('GET', '/api/games')).status, 401);
    assert.strictEqual((await call('GET', '/api/games')).status, 200, 'основное устройство осталось');
});
// Установка с прежней кукой: кука — сам ключ сессии, которым раньше входили все устройства
const legacyCall = (method, url, extra = {}) => call(method, url, { auth: false, headers: { cookie: `${COOKIE}=${dbService.getSessionToken()}` }, ...extra });
test('обновление: прежняя кука в окне открывает библиотеку и меняется на вход устройства; за окном и после смены пароля — нет', async (t) => {
    t.after(() => { dbService.legacyUntil = 0; });
    const until = Date.now() + 3600e3;
    dbService.legacyUntil = until;
    const first = await legacyCall('GET', '/api/games');
    assert.strictEqual(first.status, 200);
    const swapped = cookieFrom(first).value;
    assert.match(swapped, /^[0-9a-f]{64}$/);
    assert.notStrictEqual(swapped, dbService.getSessionToken());
    assert.match(cookieFrom(first).line, /HttpOnly/i);
    assert.strictEqual((await call('GET', '/api/games', { auth: false, headers: { cookie: `${COOKIE}=${swapped}` } })).status, 200, 'новая кука сама по себе годится');
    // Вход живёт не дольше окна: старая кука не жила бы дольше
    const row = await dbService.get().get('SELECT expires_at AS e FROM sessions ORDER BY created_at DESC LIMIT 1');
    assert.strictEqual(row.e, until);
    // Страница шлёт десяток запросов разом со старой кукой — вход на всех один
    const burst = await Promise.all([1, 2, 3, 4, 5].map(() => legacyCall('GET', '/api/games')));
    assert.strictEqual(new Set(burst.map((r) => cookieFrom(r).value)).size, 1);
    // Выход на устройстве, которое обменяло куку, не возвращает старую: она ещё в окне, но обмен — уже новый вход, а не вход вечный
    // Окно вышло — кука не годится и ничего не выставляет
    dbService.legacyUntil = Date.now() - 1;
    const late = await legacyCall('GET', '/api/games');
    assert.strictEqual(late.status, 401);
    assert.strictEqual(cookieFrom(late).value, '');
    assert.strictEqual((await call('GET', '/api/games', { auth: false, headers: { cookie: `${COOKIE}=${swapped}` } })).status, 200, 'обмененный вход окно не трогает');
    // Смена пароля закрывает окно: устройство, не успевшее обновиться, с прежней кукой не войдёт
    dbService.legacyUntil = Date.now() + 3600e3;
    const NEW = 'window closing passphrase';
    assert.strictEqual((await call('POST', '/api/account/password', { json: { current: PASS, next: NEW } })).status, 200);
    assert.strictEqual(dbService.legacyUntil, 0);
    assert.strictEqual((await dbService.get().get("SELECT value FROM settings WHERE key = 'legacy_session_until'")).value, '0');
    assert.strictEqual((await legacyCall('GET', '/api/games')).status, 401);
    assert.strictEqual((await call('GET', '/api/games', { auth: false, headers: { cookie: `${COOKIE}=${swapped}` } })).status, 401, 'обменянный вход тоже вышел вместе с остальными');
    assert.strictEqual((await call('POST', '/api/account/password', { json: { current: NEW, next: PASS } })).status, 200);
});
test('обновление: вкладка игры, открытая до него, сохраняет в окне; новый запуск пишет по ключу сессии, и окно ему не нужно', async (t) => {
    const { createGameApp, gameKey, revOf, sessionKey } = require('./src/routes/play.js');
    // Своя игра: странице нужен <body>, в него вставляется window.__RPG
    const GAME = 'Upgrade_Game';
    fs.mkdirSync(path.join(root, GAME, 'www', 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, GAME, 'www', 'index.html'), '<html><body></body></html>');
    fs.writeFileSync(path.join(root, GAME, 'www', 'data', 'System.json'), '{}');
    const sessions = require('./src/utils/sessions.js');
    const saved = [];
    const store = { list: async () => ({}), write: async (id, slot, value) => { saved.push([id, slot, value]); return 'saved'; }, remove: async () => {} };
    const gameApp = createGameApp({
        secret: () => dbService.getSessionToken(), sessions: { find: sessions.findById, legacyOpen: () => dbService.legacyOpen() },
        store, publicDir: path.join(__dirname, 'public'),
    });
    const gameServer = gameApp.listen(0, '127.0.0.1');
    await new Promise((r) => gameServer.once('listening', r));
    t.after(() => { gameServer.close(); dbService.legacyUntil = 0; });
    const send = (method, url, body) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: gameServer.address().port, path: url, method, headers: body ? { 'content-type': 'application/json' } : {} }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
        });
        req.on('error', reject);
        req.end(body && JSON.stringify(body));
    });
    const save = (key, value) => send('POST', `/saves/${key}/${GAME}/${encodeURIComponent('RPG File1')}`, { value, updatedAt: 1 });
    const fileKey = gameKey(dbService.getSessionToken(), GAME, await revOf(GAME));
    // Вход этой проверки — свой: в конце он закрывается, а общая кука нужна следующим тестам
    const mine = cookieFrom(await login()).value;
    const sid = (await call('POST', `/api/play/${GAME}`, { auth: false, headers: { cookie: `${COOKIE}=${mine}` } })).data.session.slice(0, 16);
    const live = sessionKey(dbService.getSessionToken(), sid, GAME);

    // Окно открыто: страница, загруженная до обновления, держит адрес с ключом файлов — и пишет как прежде
    dbService.legacyUntil = Date.now() + 3600e3;
    assert.strictEqual((await save(fileKey, 'old tab')).status, 200);
    assert.strictEqual((await save(live, 'new tab')).status, 200);
    assert.deepStrictEqual(saved.map((x) => x[2]), ['old tab', 'new tab']);
    // index.html: с ?s= адреса записи по ключу сессии, без него — по ключу файлов (пока окно открыто)
    const page = (query) => send('GET', `/g/${fileKey}/${GAME}/www/index.html${query}`);
    assert.match((await page(`?s=${live}`)).body, new RegExp(`"saves":"/saves/${live}".*"errors":"/errors/${live}"`));
    assert.match((await page('')).body, new RegExp(`"saves":"/saves/${fileKey}"`));
    assert.strictEqual((await send('GET', `/g/${fileKey}/${GAME}/www/index.html?s=${'0'.repeat(48)}`)).status, 200, 'ключ не подошёл — как без него');

    // Окно закрыто: ключ файлов больше не пишет, ключ сессии — пишет; страница без живого ключа не открывается, остальные файлы — как были
    dbService.legacyUntil = 0;
    assert.strictEqual((await save(fileKey, 'late')).status, 403);
    assert.strictEqual((await save(live, 'after window')).status, 200);
    assert.strictEqual((await send('GET', `/saves/${fileKey}/${GAME}`)).status, 403);
    assert.strictEqual((await send('GET', `/saves/${live}/${GAME}`)).status, 200);
    assert.strictEqual((await page('')).status, 403);
    assert.strictEqual((await page(`?s=${'0'.repeat(48)}`)).status, 403);
    const withKey = await page(`?s=${live}`);
    assert.deepStrictEqual([withKey.status, /"saves":"\/saves\/[0-9a-f]{48}"/.test(withKey.body)], [200, true]);
    assert.strictEqual((await send('GET', `/g/${fileKey}/${GAME}/www/data/System.json`)).status, 200, 'файлы игры по адресу файлов открываются и без окна');
    // Ключ чужой игры не подходит
    assert.strictEqual((await send('GET', `/saves/${sessionKey(dbService.getSessionToken(), sid, 'Other')}/${GAME}`)).status, 403);

    // Вход закрыт (выход, сброс) — ключ сессии перестаёт писать
    await sessions.end(sid);
    assert.strictEqual((await save(live, 'ended')).status, 403);
    assert.deepStrictEqual(saved.map((x) => x[2]), ['old tab', 'new tab', 'after window']);
});
test('тело: сжатый запрос с лишними байтами после него не роняет процесс (body-parser GHSA-27r3-jxmh-p828)', async () => {
    // Один целый gzip-кадр, затем лишние байты отдельным куском. До 1.20.9 body-parser отвечал на запрос, а запоздавший
    // кусок доходил до уже закрытого декодера без обработчика ошибки: uncaughtException — и процесса нет. Вход не нужен:
    // тело разбирается до маршрутов. Запускатель тестов сам ловит такие ошибки, и процесс в тесте выживает даже со старой
    // версией, — поэтому считаем их своим обработчиком, а не только спрашиваем, отвечает ли сервер
    const zlib = require('zlib');
    const net = require('net');
    const frame = zlib.gzipSync(Buffer.from('{"username":"x","password":"y"}'));
    const head = Buffer.concat([frame, Buffer.from([0x00])]);  // кадр + 1 байт: ответ успеет уйти
    const tail = Buffer.alloc(32, 0xff);                       // мусор позже — он и ронял процесс
    const crashes = [];
    const onCrash = (e) => crashes.push(e.message);
    process.on('uncaughtException', onCrash);
    await new Promise((resolve, reject) => {
        const s = net.connect(port, '127.0.0.1');
        s.on('error', reject);
        s.on('connect', () => {
            s.write(`POST /api/login HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Encoding: gzip\r\nContent-Length: ${head.length + tail.length}\r\n\r\n`);
            s.write(head);
            setTimeout(() => s.write(tail), 150);
        });
        s.on('data', () => {});
        setTimeout(() => { s.destroy(); resolve(); }, 450);
    }).finally(() => process.off('uncaughtException', onCrash));
    assert.deepStrictEqual(crashes, [], 'необработанной ошибки нет: без запускателя тестов она остановила бы сервер');
    assert.strictEqual((await call('GET', '/api/setup/status')).status, 200, 'сервер пережил сжатый запрос с хвостом');
});
test('сокет: вход кладёт соединение в комнаты входа, человека и owner; выход рвёт только свои вкладки', async (t) => {
    const WebSocket = require('ws');
    const sockets = ioServer.listen(0, '127.0.0.1');
    await new Promise((r) => sockets.once('listening', r));
    t.after(() => { for (const s of io.sockets.sockets.values()) s.disconnect(true); sockets.close(); dbService.legacyUntil = 0; });
    const connect = async (token) => {
        const ws = new WebSocket(`ws://127.0.0.1:${sockets.address().port}/socket.io/?EIO=4&transport=websocket`, { headers: { cookie: `${COOKIE}=${token}` } });
        const closed = new Promise((r) => ws.on('close', r));
        const text = (d) => d.toString();
        const connected = new Promise((resolve, reject) => {
            ws.on('error', reject);
            ws.on('message', (d) => { if (text(d) === '0' || text(d).startsWith('0{')) ws.send('40'); if (text(d).startsWith('40')) resolve(); });
        });
        await Promise.race([connected, closed.then(() => { throw new Error('сокет не принят'); })]);
        ws.closed = closed;
        return ws;
    };
    const phone = cookieFrom(await login()).value;
    const mine = await connect(cookie);
    const other = await connect(phone);
    const rooms = (ws) => [...io.sockets.sockets.values()].filter((s) => s.request.headers.cookie.endsWith(ws === mine ? cookie : phone))[0].rooms;
    const sidOf = async (token) => (await require('./src/utils/sessions.js').find(token)).id;
    const myRooms = rooms(mine);
    assert.ok(myRooms.has(`session:${await sidOf(cookie)}`) && myRooms.has('owner') && myRooms.has('user:owner'));
    assert.ok(rooms(other).has(`session:${await sidOf(phone)}`));
    // Без куки и с чужой — не принимаются
    await assert.rejects(connect('0'.repeat(64)), /сокет не принят|Unexpected server response/);
    // Старая кука в окне: принимается как владелец, без комнаты входа
    dbService.legacyUntil = Date.now() + 3600e3;
    const old = await connect(dbService.getSessionToken());
    const oldSocket = [...io.sockets.sockets.values()].find((s) => s.data.legacy);
    assert.ok(oldSocket && ![...oldSocket.rooms].some((r) => r.startsWith('session:')) && oldSocket.rooms.has('owner'));
    // Окно закрылось, а сверка раз в несколько секунд проходит по эпохе: такой сокет отключается, живые остаются
    dbService.legacyUntil = 0;
    await dbService.dropDeadSockets();
    await old.closed;
    assert.strictEqual(other.readyState, WebSocket.OPEN);
    // Выход на телефоне рвёт его вкладки и не трогает вкладки этого устройства
    assert.strictEqual((await call('POST', '/api/logout', { headers: { cookie: `${COOKIE}=${phone}` }, auth: false })).status, 200);
    await other.closed;
    assert.strictEqual(mine.readyState, WebSocket.OPEN);
});
// Сервер игр (createGameApp) на свободном порту: рамки проигрывателей и их файлы. rig — как в server.js: ужатые листы Live2D и
// загруженные владельцем проигрыватели
async function gameServer(t) {
  const { createGameApp } = require('./src/routes/play.js');
  const gallery = require('./src/services/gallery.js');
  const rigLibs = require('./src/services/rigLibs.js');
  const srv = createGameApp({
    secret: () => dbService.getSessionToken(), store: { list: async () => [] }, publicDir: path.join(__dirname, 'public'),
    rig: { tex: (game, rel, max) => gallery.live2dFile(game, rel, max), lib: (sha) => rigLibs.file(sha) },
  }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  t.after(() => srv.close());
  return (url) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: srv.address().port, path: url }, (r) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, raw: Buffer.concat(chunks), body: Buffer.concat(chunks).toString() }));
    }).on('error', reject);
  });
}
test('галерея Live2D: файлы модели и ядро адрес библиотеки не отдаёт; рамка — на сервере игр с проигрывателем игры; ужатые листы — /rig/tex по ключу игры, только из перечня и своих max', async (t) => {
  const game = path.join(root, 'Live2D_Game', 'www');
  const put = (rel, data) => { fs.mkdirSync(path.dirname(path.join(game, rel)), { recursive: true }); fs.writeFileSync(path.join(game, rel), data); };
  // Настоящий PNG 3000×1000 (его ужимает ffmpeg); нет ffmpeg — эту часть пропускаем
  const big = path.join(root, 'big.png');
  const made = require('child_process').spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=3000x1000', '-frames:v', '1', big]);
  put('data/System.json', '{}');
  // Проигрыватель игры — сборка pixi-live2d-display, которую подключает включённый плагин (текст-заглушка с её приметами, не сама сборка)
  put('js/main.js', 'const scriptUrls = ["js/libs/pixi.js", "js/rmmz_core.js", "js/plugins.js"];');
  put('js/libs/pixi.js', '/*!\n * pixi.js - v5.3.12\n */\nvar PIXI = {};');
  put('js/plugins.js', 'var $plugins = [{ name: "PictureLive2D", status: true, parameters: { "json file": "[\\"hero/hero\\"]" } }, { name: "cubism4ForMZ", status: true, parameters: {} }];');
  put('js/plugins/cubism4ForMZ.js', `root["PIXI"]["live2d"] = f(); var VERSION = "0.3.0"; class Live2DModel {} class Cubism4ModelSettings {}\n/*${'x'.repeat(110 * 1024)}*/`);
  put('js/libs/live2dcubismcore.min.js', '/* MocVersion_40 MocVersion_50 */');
  put('img/live2d/hero/hero.model3.json', JSON.stringify({ Version: 3, FileReferences: { Moc: 'hero.moc3', Textures: ['hero.2048/texture_00.png'], Motions: { Idle: [{ File: 'idle.motion3.json' }] } } }));
  put('img/live2d/hero/hero.moc3', Buffer.concat([Buffer.from('MOC3'), Buffer.from([5]), Buffer.alloc(16)]));
  put('img/live2d/hero/idle.motion3.json', '{}');
  fs.mkdirSync(path.join(game, 'img', 'live2d', 'hero', 'hero.2048'), { recursive: true });
  if (made.status === 0) fs.copyFileSync(big, path.join(game, 'img', 'live2d', 'hero', 'hero.2048', 'texture_00.png'));
  else fs.writeFileSync(path.join(game, 'img', 'live2d', 'hero', 'hero.2048', 'texture_00.png'), PNG);
  put('img/live2d/other/other.model3.json', '{}'); // вне списка плагина
  put('img/live2d/other/other.png', PNG);
  put('secret.txt', 'x');
  const gallery = require('./src/services/gallery.js');
  await gallery.forget('Live2D_Game');
  await gallery.build('Live2D_Game').promise;
  // Прежний адрес файлов модели на адресе библиотеки закрыт: ядро из папки игры там исполнялось бы со входом владельца
  for (const f of ['img/live2d/hero/hero.model3.json', 'js/libs/live2dcubismcore.min.js']) {
    const res = await call('GET', `/api/gallery/Live2D_Game/live2d?f=${encodeURIComponent(f)}`);
    assert.ok(res.status === 404 && !/javascript/.test(res.headers['content-type'] || ''), f);
  }

  const res = await call('GET', '/api/gallery/Live2D_Game/rig-frame?kind=live2d');
  assert.strictEqual(res.status, 200);
  const d = res.data;
  const play = (await call('POST', '/api/play/Live2D_Game')).data;
  assert.strictEqual(d.base, `${play.path}www/`, 'тот же ключ, что у запуска игры; модели — от папки с img/');
  assert.match(d.page, /^\/rig\/live2d\.html\?v=\d+$/);
  assert.deepStrictEqual(d.runtime, { driver: 'pld', scripts: ['js/libs/pixi.js', 'js/libs/live2dcubismcore.min.js', 'js/plugins/cubism4ForMZ.js'], lib: '0.3.0', pixi: '5.3.12', moc: 5 });
  assert.strictEqual(d.spare, null, 'своих файлов владелец не загружал');
  const key = play.path.split('/')[2];
  assert.strictEqual(d.tex, `/rig/tex/${key}/Live2D_Game/`);
  assert.strictEqual(d.lib, `/rig/lib/${key}/Live2D_Game/`);

  const get = await gameServer(t);
  const page = await get(d.page);
  assert.strictEqual(page.status, 200);
  const v = d.page.split('=')[1];
  assert.ok(page.body.includes(`/rig/rig.js?v=${v}`) && page.body.includes(`/rig/live2d.js?v=${v}`), 'общий скрипт рамок и проигрыватель — той же версии');
  assert.ok(page.headers['content-security-policy'].includes("connect-src 'self'"), 'рамка — под тем же запретом на чужие сайты, что игры');
  for (const f of ['rig.js', 'live2d.js']) assert.match((await get(`/rig/${f}?v=${v}`)).headers['cache-control'], /immutable/, f);
  // Ядро рамка берёт из папки игры по ключу запуска
  assert.strictEqual((await get(`${d.base}js/libs/live2dcubismcore.min.js`)).status, 200);

  // Ужатые листы: только из перечня оглавления, только картинки, только свои max и только с ключом этой игры
  const tex = (rel, q) => get(`${d.tex}${rel}${q}`);
  const T = 'img/live2d/hero/hero.2048/texture_00.png';
  const one = await tex(T, '?max=2048');
  assert.deepStrictEqual([one.status, one.headers['content-type']], [200, 'image/png']);
  assert.strictEqual((await tex('IMG/Live2D/Hero/HERO.2048/texture_00.png', '?max=2048')).status, 200, 'регистр букв не важен');
  for (const [rel, q] of [[T, '?max=1000'], [T, '?max=abc'], [T, ''], ['img/live2d/hero/hero.moc3', '?max=2048'], ['img/live2d/hero/hero.model3.json', '?max=2048'],
    ['js/libs/live2dcubismcore.min.js', '?max=2048'], ['img/live2d/other/other.png', '?max=2048'], ['img/live2d/hero/%2e%2e/%2e%2e/%2e%2e/secret.txt', '?max=2048']]) {
    assert.strictEqual((await tex(rel, q)).status, 404, `${rel}${q}`);
  }
  assert.strictEqual((await get(`/rig/tex/${'0'.repeat(32)}/Live2D_Game/${T}?max=2048`)).status, 403, 'без ключа игры');
  assert.strictEqual((await get(`/rig/tex/${key}/${GAME}/${T}?max=2048`)).status, 403, 'ключ другой игры');
  if (made.status !== 0) return;
  // Ужатие: лист 3000×1000 при max=1024 — 1024 по длинной стороне, копия одна на размер; лист меньше max — как есть
  const size = (buf) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];
  assert.deepStrictEqual(size((await tex(T, '?max=1024')).raw), [1024, 341]);
  assert.deepStrictEqual(size((await tex(T, '?max=2048')).raw), [2048, 683]);
  assert.deepStrictEqual(size((await tex(T, '?max=4096')).raw), [3000, 1000]);
  assert.strictEqual(fs.readdirSync(path.join(gallery.mediaDir, 'Live2D_Game', 'live2d')).filter((n) => n.endsWith('.png')).length, 2, 'по копии на каждый размер');
});
test('свои проигрыватели: загружает и удаляет только владелец; вид — по тексту; файл получает лишь рамка на сервере игр по ключу игры; запасной — в rig-frame', async (t) => {
  // Игра без проигрывателя Live2D: модель есть, ядро есть, сборки нет (тексты-заглушки, не сами файлы)
  const ID = 'Live2D_Bare_Game';
  const dir = path.join(root, ID);
  const put = (rel, data) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), data); };
  put('index.html', '<html></html>');
  put('data/System.json', '{}');
  put('js/main.js', 'const scriptUrls = ["js/libs/pixi.js", "js/plugins.js"];');
  put('js/libs/pixi.js', '/*!\n * pixi.js - v5.3.12\n */\nvar PIXI = {};');
  put('js/plugins.js', 'var $plugins = [{ name: "PictureLive2D", status: true, parameters: { "json file": "[\\"a/a\\"]" } }];');
  put('js/libs/live2dcubismcore.min.js', '/* MocVersion_40 MocVersion_50 */');
  put('img/live2d/a/a.model3.json', JSON.stringify({ Version: 3, FileReferences: { Moc: 'a.moc3', Textures: ['t.png'], Motions: { Idle: [{ File: 'i.motion3.json' }] } } }));
  put('img/live2d/a/a.moc3', Buffer.concat([Buffer.from('MOC3'), Buffer.from([5]), Buffer.alloc(16)]));
  put('img/live2d/a/t.png', PNG);
  put('img/live2d/a/i.motion3.json', '{}');
  await dbService.get().run(`INSERT OR REPLACE INTO games (id, title, cover, tags, description, rating, lastPlayed, addedAt, scraped, ready, size, meta_status)
    VALUES (?, ?, '', '[]', '', 0, 0, ?, 1, 1, 1024, 'ok')`, [ID, ID, Date.now()]);
  const gallery = require('./src/services/gallery.js');
  const rigLibs = require('./src/services/rigLibs.js');
  t.after(async () => {
    for (const x of await rigLibs.list()) await rigLibs.remove(x.sha256);
    await dbService.get().run('DELETE FROM games WHERE id = ?', [ID]);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(path.join(root, '_media', ID), { recursive: true, force: true });
  });
  await gallery.build(ID).promise;
  const up = (name, text) => call('POST', `/api/rig-libs?name=${encodeURIComponent(name)}`, { raw: Buffer.from(text), headers: { 'content-type': 'text/javascript' } });

  const empty = await call('GET', '/api/rig-libs');
  assert.deepStrictEqual([empty.status, empty.data.libs, empty.data.isolated, empty.data.max], [200, [], true, 24]);
  assert.strictEqual((await call('GET', `/api/gallery/${ID}/rig-frame?kind=live2d`)).data.runtime, null, 'в игре нет проигрывателя');
  assert.strictEqual((await call('GET', `/api/gallery/${ID}/rig-frame?kind=live2d`)).data.spare, null, 'и своего нет');

  // Отказы: не то, плагин игры, не текст, слишком большой
  assert.deepStrictEqual([(await up('x.js', 'alert(1)')).status, (await up('x.js', 'alert(1)')).data.reason], [400, 'unknown']);
  assert.strictEqual((await up('PictureSpine.js', 'PluginManager.parameters("x"); var pixi_spine; function SkeletonJson() {} PIXI.spine = pixi_spine;')).data.reason, 'plugin');
  assert.strictEqual((await call('POST', '/api/rig-libs?name=a.js', { raw: Buffer.from([0x41, 0, 0x42]) })).data.reason, 'not-js');
  const huge = await call('POST', '/api/rig-libs?name=a.js', { raw: Buffer.alloc(8 * 1024 * 1024 + 10, 0x20) });
  assert.deepStrictEqual([huge.status, huge.data?.reason], [413, 'too-big']);

  // Сборка pixi-live2d-display (из другой игры или с официальной страницы): с ядром и PIXI игры — запасной проигрыватель
  const pld = await up('../cubism4<ForMZ>.js', 'root["PIXI"]["live2d"] = f(); var VERSION = "0.3.0"; class Live2DModel {} class Cubism4ModelSettings {}');
  assert.strictEqual(pld.status, 200);
  const sha = pld.data.lib.sha256;
  assert.deepStrictEqual([pld.data.lib.name, pld.data.lib.kind, pld.data.lib.version, pld.data.lib.pixi], ['cubism4ForMZ.js', 'l2d', '0.3.0', 5]);
  assert.strictEqual((await up('copy.js', 'root["PIXI"]["live2d"] = f(); var VERSION = "0.3.0"; class Live2DModel {} class Cubism4ModelSettings {}')).data.reason, 'same');
  assert.deepStrictEqual((await call('GET', '/api/rig-libs')).data.libs.map((x) => x.sha256), [sha]);
  const d = (await call('GET', `/api/gallery/${ID}/rig-frame?kind=live2d`)).data;
  assert.deepStrictEqual(d.spare, { driver: 'pld', scripts: ['js/libs/pixi.js', 'js/libs/live2dcubismcore.min.js', { lib: sha }], pixi: '5.3.12', lib: '0.3.0', moc: 5, spare: true });

  // Файл отдаёт только сервер игр, только по ключу игры; адрес по хешу — надолго. Адрес библиотеки его не отдаёт нигде
  const get = await gameServer(t);
  const js = await get(`${d.lib}${sha}.js`);
  assert.deepStrictEqual([js.status, js.headers['content-type'], js.headers['x-content-type-options']], [200, 'text/javascript; charset=utf-8', 'nosniff']);
  assert.match(js.headers['cache-control'], /immutable/);
  assert.ok(js.body.includes('Cubism4ModelSettings'));
  assert.strictEqual((await get(`/rig/lib/${'0'.repeat(32)}/${ID}/${sha}.js`)).status, 403, 'без ключа игры');
  assert.strictEqual((await get(`${d.lib}${'0'.repeat(64)}.js`)).status, 404, 'не из списка');
  assert.strictEqual((await get(`${d.lib}index.json`)).status, 404);
  assert.ok(!(await call('GET', `/_media/.rig-libs/${sha}.js`)).raw.toString().includes('Cubism4ModelSettings'), 'адрес библиотеки файл не отдаёт');

  // Удаление: файла больше нет нигде, запасного тоже
  assert.strictEqual((await call('DELETE', `/api/rig-libs/${sha}`)).status, 200);
  assert.strictEqual((await call('DELETE', `/api/rig-libs/${sha}`)).status, 404);
  assert.strictEqual((await get(`${d.lib}${sha}.js`)).status, 404);
  assert.strictEqual((await call('GET', `/api/gallery/${ID}/rig-frame?kind=live2d`)).data.spare, null);
  assert.strictEqual((await call('GET', '/api/rig-libs', { auth: false })).status, 401);
});
test('галерея: сборка в своём процессе не удалась — 503 с кодом gallery-build-failed; ?retry=1 доходит до state', async (t) => {
  const gallery = require('./src/services/gallery.js');
  const seen = [];
  t.mock.method(gallery, 'state', async (id, opts) => {
    seen.push(opts);
    if (opts?.retry) return { state: 'building', done: 0, total: 0 };
    throw Object.assign(new Error('gallery build failed'), { status: 503, reason: 'gallery-build-failed' });
  });
  const failed = await call('GET', '/api/gallery/Live2D_Game');
  assert.strictEqual(failed.status, 503);
  assert.strictEqual(failed.data.reason, 'gallery-build-failed');
  const again = await call('GET', '/api/gallery/Live2D_Game?retry=1');
  assert.strictEqual(again.status, 200);
  assert.deepStrictEqual(seen, [{ retry: false }, { retry: true }]);
  // Прочая ошибка — по-прежнему 500 и без reason
  gallery.state.mock.mockImplementation(async () => { throw new Error('boom'); });
  const other = await call('GET', '/api/gallery/Live2D_Game');
  assert.deepStrictEqual([other.status, other.data.reason], [500, undefined]);
});
test('проигрыватель Spine из игры: рамка на адресе игр с ключом запуска, рантайм — из папки игры; без него — null, страница рамки открыта', async (t) => {
  // Игра с pixi и pixi-spine в js/libs (тексты-заглушки с приметами pixi-spine, не сам рантайм) и игра без него
  const SP = 'Spine_Rig_Game', NO = 'Spine_None_Game';
  const make = async (id, files) => {
    for (const [rel, text] of Object.entries({ 'www/img/.keep': '', 'www/index.html': '<html><body></body></html>', ...files })) {
      fs.mkdirSync(path.dirname(path.join(root, id, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, id, rel), text);
    }
    await dbService.get().run(`INSERT OR REPLACE INTO games (id, title, cover, tags, description, rating, lastPlayed, addedAt, scraped, ready, size, meta_status)
      VALUES (?, ?, '', '[]', '', 0, 0, ?, 1, 1, 1024, 'ok')`, [id, id, Date.now()]);
  };
  t.after(async () => {
    for (const id of [SP, NO]) {
      await dbService.get().run('DELETE FROM games WHERE id = ?', [id]);
      fs.rmSync(path.join(root, id), { recursive: true, force: true });
      fs.rmSync(path.join(root, '_media', id), { recursive: true, force: true });
    }
  });
  await make(SP, {
    'www/js/main.js': 'const scriptUrls = ["js/libs/pixi.js", "js/rmmz_core.js", "js/plugins.js"];',
    'www/js/libs/pixi.js': '/*!\n * pixi.js - v5.3.12\n */\nvar PIXI = {};',
    'www/js/libs/pixi-spine.js': 'var pixi_spine; function detectSpineVersion() {} var VER38 = 38, VER41 = 41; function SkeletonJson() {}\nif (typeof pixi_spine !== "undefined") { Object.assign(this.PIXI.spine, pixi_spine); }',
    'www/js/plugins.js': 'var $plugins = [{"name":"PictureSpine","status":true,"description":"","parameters":{}}];',
    'www/js/plugins/PictureSpine.js': 'js.src = "js/libs/pixi-spine.js";',
  });
  await make(NO, { 'www/js/main.js': 'const scriptUrls = ["js/libs/pixi.js"];', 'www/js/libs/pixi.js': 'var PIXI = {};' });

  const res = await call('GET', `/api/gallery/${SP}/rig-frame`);
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.headers['cache-control'], 'no-store');
  const d = res.data;
  const play = (await call('POST', `/api/play/${SP}`)).data;
  assert.strictEqual(d.mode, 'frame');
  assert.strictEqual(d.base, `${play.path}www/`, 'тот же ключ, что у запуска игры; наборы — от папки с img/');
  assert.strictEqual(d.check, play.check);
  assert.strictEqual(d.port, '8081');
  assert.match(d.page, /^\/rig\/spine\.html\?v=\d+$/);
  assert.deepStrictEqual(d.runtime, { scripts: ['js/libs/pixi.js', 'js/libs/pixi-spine.js'], reads: ['3.8', '4.1'], binary: false, pixi: '5.3.12' });
  assert.strictEqual((await call('GET', `/api/gallery/${NO}/rig-frame`)).data.runtime, null, 'pixi есть, pixi-spine нет');
  assert.strictEqual((await call('GET', '/api/gallery/No_Such_Game_Zz/rig-frame')).status, 404);
  assert.strictEqual((await call('GET', `/api/gallery/${SP}/rig-frame`, { auth: false })).status, 401);

  // Страница рамки и её скрипт — на сервере игр, без входа (своего в них ничего); скрипт по версии — надолго
  const { createGameApp } = require('./src/routes/play.js');
  const srv = createGameApp({ secret: () => dbService.getSessionToken(), store: { list: async () => [] }, publicDir: path.join(__dirname, 'public') }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const get = (url) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: srv.address().port, path: url }, (r) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks).toString() }));
    }).on('error', reject);
  });
  try {
    const page = await get(d.page);
    assert.strictEqual(page.status, 200);
    assert.match(page.headers['content-type'], /^text\/html/);
    assert.ok(page.body.includes(`/rig/spine.js?v=${d.page.split('=')[1]}`), 'скрипт рамки — той же версии');
    assert.ok(page.headers['content-security-policy'].includes("connect-src 'self'"), 'рамка — под тем же запретом на чужие сайты, что игры');
    const js = await get(`/rig/spine.js?v=${d.page.split('=')[1]}`);
    assert.strictEqual(js.status, 200);
    assert.match(js.headers['cache-control'], /immutable/);
    // Файлы игры рамка берёт по ключу запуска: рантайм отдаётся, без ключа — нет
    assert.strictEqual((await get(`${d.base}js/libs/pixi-spine.js`)).status, 200);
    assert.strictEqual((await get(`/g/${'0'.repeat(32)}/${SP}/www/js/libs/pixi-spine.js`)).status, 403);
  } finally { srv.close(); }
});
test('галерея: обложка плитки Live2D — PUT только JPEG и только для набора из оглавления, первая остаётся, в оглавлении отмечена', async () => {
  const gallery = require('./src/services/gallery.js');
  const key = (await call('GET', '/api/gallery/Live2D_Game')).data.albums.find((a) => a.live2d).key;
  const put = (k, body, opts) => call('PUT', `/api/gallery/Live2D_Game/rig-cover?key=${encodeURIComponent(k)}`, { raw: body, ...opts });
  const get = (k, id = 'Live2D_Game') => call('GET', `/api/gallery/${id}/rig-cover?key=${encodeURIComponent(k)}`);
  const jpeg = (n, tag) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(tag), Buffer.alloc(n)]);
  const flag = async () => (await call('GET', '/api/gallery/Live2D_Game')).data.albums.find((a) => a.key === key).rigCover;
  fs.rmSync(path.join(gallery.mediaDir, 'Live2D_Game', 'rig-covers'), { recursive: true, force: true });
  assert.strictEqual(await flag(), undefined, 'пока обложки нет — без отметки');
  assert.strictEqual((await get(key)).status, 404);
  assert.strictEqual((await put('нет такого', jpeg(10, 'a'))).status, 404, 'чужой ключ');
  assert.strictEqual((await put('', jpeg(10, 'a'))).status, 404, 'пустой ключ');
  assert.strictEqual((await put(key, Buffer.from('GIF89a not a jpeg'))).status, 400, 'не JPEG');
  assert.strictEqual((await put(key, Buffer.alloc(0))).status, 400, 'пустое тело');
  assert.strictEqual((await put(key, jpeg(300 * 1024, 'big'))).status, 413, 'больше 256 КБ');
  assert.strictEqual((await put(key, jpeg(10, 'a'), { auth: false })).status, 401);
  assert.strictEqual((await call('PUT', `/api/gallery/${GAME}/rig-cover?key=${encodeURIComponent(key)}`, { raw: jpeg(10, 'a') })).status, 404, 'набор другой игры');
  assert.strictEqual(fs.existsSync(path.join(gallery.mediaDir, 'Live2D_Game', 'rig-covers')), false, 'отказы ничего не записали');
  assert.strictEqual((await put(key, jpeg(10, 'tiny'))).status, 204);
  assert.strictEqual((await put(key, jpeg(3000, 'first'))).status, 204, 'почти пустую обложку (меньше 2 КБ) заменяет более полная');
  assert.strictEqual((await put(key, jpeg(4000, 'second'))).status, 204, 'повтор — тоже 204, но полную не меняет');
  assert.strictEqual((await put(key, jpeg(10, 'third'))).status, 204);
  const got = await get(key);
  assert.deepStrictEqual([got.status, got.headers['content-type']], [200, 'image/jpeg']);
  assert.ok(got.raw.includes('first') && !got.raw.includes('second'), 'осталась первая');
  assert.strictEqual(await flag(), true, 'в оглавлении набор отмечен');
  assert.deepStrictEqual(fs.readdirSync(path.join(gallery.mediaDir, 'Live2D_Game', 'rig-covers')).filter((n) => n.endsWith('.jpg')).length, 1);
  assert.deepStrictEqual(fs.readdirSync(path.join(gallery.mediaDir, 'Live2D_Game', 'rig-covers')).filter((n) => n.endsWith('.tmp')), [], 'временных файлов не осталось');
  assert.strictEqual((await get('нет такого')).status, 404);
  assert.strictEqual((await put('../../etc/passwd', jpeg(3000, 'x'))).status, 404, 'путь в ключе — не набор');
  assert.strictEqual((await call('PUT', `/api/gallery/nope_game/rig-cover?key=${encodeURIComponent(key)}`, { raw: jpeg(3000, 'x') })).status, 404, 'игры нет');
  // Обычный альбом (не Spine и не Live2D) в оглавлении есть, но обложку набора для него не принимаем
  const realCached = gallery.cached;
  gallery.cached = async (gid) => { const ix = await realCached.call(gallery, gid); return { ...ix, albums: [...ix.albums, { key: 'pictures/cg', kind: 'cg', files: ['pictures/cg.png'] }] }; };
  try { assert.strictEqual((await put('pictures/cg', jpeg(3000, 'x'))).status, 404, 'обычный альбом — не набор'); } finally { gallery.cached = realCached; }
  // Два устройства сразу: остаётся ровно одна из присланных, файл целый
  fs.rmSync(path.join(gallery.mediaDir, 'Live2D_Game', 'rig-covers'), { recursive: true, force: true });
  const both = await Promise.all([put(key, jpeg(3000, 'racea')), put(key, jpeg(3000, 'raceb'))]);
  assert.deepStrictEqual(both.map((r) => r.status), [204, 204]);
  const won = (await get(key)).raw;
  assert.ok(won.includes('racea') !== won.includes('raceb'), 'одна из двух, не смесь');
  assert.deepStrictEqual(fs.readdirSync(path.join(gallery.mediaDir, 'Live2D_Game', 'rig-covers')).length, 1);
  assert.strictEqual((await get(key, GAME)).status, 404, 'у другой игры такого набора нет');
  // Пересборка оглавления обложку не трогает
  await gallery.forget('Live2D_Game');
  await gallery.build('Live2D_Game').promise;
  assert.strictEqual(await flag(), true, 'обложка пережила пересборку');
});
test('галерея: большой PNG по Accept: image/webp — лёгкая копия на том же адресе, иначе и по ?orig=1 — оригинал', async (t) => {
  const { spawnSync } = require('child_process');
  if (spawnSync('ffmpeg', ['-version']).status !== 0) return t.skip('нет ffmpeg');
  const www = path.join(root, GAME, 'www');
  const pics = path.join(www, 'img', 'pictures');
  fs.mkdirSync(pics, { recursive: true });
  const big = path.join(pics, 'view_big.png');
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=s=480x360:seed=4:d=1', '-vf', 'noise=alls=25:allf=t', '-frames:v', '1', big]);
  fs.writeFileSync(path.join(pics, 'view_small.png'), PNG);
  const gallery = require('./src/services/gallery.js');
  // Копию здесь ждём до конца (по умолчанию человек её не ждёт вовсе): так первый же ответ — копия
  const wait = gallery.viewWaitMs;
  gallery.viewWaitMs = 60 * 1000;
  t.after(async () => { gallery.viewWaitMs = wait; fs.rmSync(big, { force: true }); fs.rmSync(path.join(pics, 'view_small.png'), { force: true }); await gallery.forget(GAME); });
  await gallery.forget(GAME);
  await gallery.build(GAME).promise;
  const url = (f, q = '') => `/api/gallery/${GAME}/image?f=${encodeURIComponent(f)}${q}`;
  const webp = { accept: 'image/avif,image/webp,image/apng,*/*;q=0.8' };
  const original = fs.readFileSync(big);
  assert.ok(original.length >= 256 * 1024, 'картинка для проверки не меньше порога');

  const light = await call('GET', url('img/pictures/view_big.png'), { headers: webp });
  assert.deepStrictEqual([light.status, light.headers['content-type']], [200, 'image/webp']);
  assert.match(light.headers.vary, /Accept/);
  assert.strictEqual(light.raw.subarray(8, 12).toString(), 'WEBP');
  assert.ok(light.raw.length <= original.length * 0.8);
  // Без Accept (curl, старый браузер), по ?orig=1 и у маленького файла — оригинал, и везде Vary
  const plain = await call('GET', url('img/pictures/view_big.png'), { headers: { accept: '*/*' } });
  assert.deepStrictEqual([plain.status, plain.headers['content-type'], plain.raw.equals(original)], [200, 'image/png', true]);
  assert.match(plain.headers.vary, /Accept/);
  const orig = await call('GET', url('img/pictures/view_big.png', '&orig=1'), { headers: webp });
  assert.deepStrictEqual([orig.headers['content-type'], orig.raw.equals(original)], ['image/png', true]);
  const small = await call('GET', url('img/pictures/view_small.png'), { headers: webp });
  assert.deepStrictEqual([small.headers['content-type'], small.raw.equals(PNG)], ['image/png', true]);
  // Пустой файл-маркер: копия не вышла или вышла не легче — отдаём оригинал и копию заново не делаем
  const dir = path.join(gallery.mediaDir, GAME, 'view');
  const copies = fs.readdirSync(dir).filter((n) => n.endsWith('.webp'));
  assert.ok(copies.length >= 1);
  for (const n of copies) fs.writeFileSync(path.join(dir, n), '');
  const marked = await call('GET', url('img/pictures/view_big.png'), { headers: webp });
  assert.deepStrictEqual([marked.headers['content-type'], marked.raw.equals(original)], ['image/png', true]);
  assert.strictEqual(fs.statSync(path.join(dir, copies[0])).size, 0, 'маркер не перезаписан');
  assert.strictEqual((await call('GET', url('img/pictures/none.png'), { headers: webp })).status, 404);
  assert.strictEqual(light.headers['cache-control'], 'private, max-age=86400');
  // Копия не успела за время ожидания: оригинал сейчас, но браузер держит его минуту — потом возьмёт лёгкую
  fs.rmSync(dir, { recursive: true, force: true });
  gallery.viewWaitMs = 0;
  const soon = await call('GET', url('img/pictures/view_big.png'), { headers: webp });
  assert.deepStrictEqual([soon.status, soon.headers['content-type'], soon.headers['cache-control'], soon.raw.equals(original)], [200, 'image/png', 'private, max-age=60', true]);
  for (let i = 0; i < 100 && gallery.viewJobs.size; i++) await new Promise((r) => setTimeout(r, 50));
  const later = await call('GET', url('img/pictures/view_big.png'), { headers: webp });
  assert.deepStrictEqual([later.headers['content-type'], later.headers['cache-control']], ['image/webp', 'private, max-age=86400'], 'в следующий раз — копия');
});
test('лента ставит отданные кадры в очередь лёгких копий (gallery.queueViews)', async (t) => {
  const gallery = require('./src/services/gallery.js');
  const frames = [{ file: 'img/pictures/a.png', w: 816, h: 624, key: 'a' }, { file: 'img/pictures/b.png', w: 816, h: 624, key: 'b' }];
  t.mock.method(gallery, 'feedGames', async () => [{ id: GAME, total: 2, frames }]);
  const queued = t.mock.method(gallery, 'queueViews', () => {});
  const r = await call('GET', '/api/pictures/feed');
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.data.games.map((g) => g.frames.map((f) => f.file)), [['img/pictures/a.png', 'img/pictures/b.png']]);
  assert.deepStrictEqual(queued.mock.calls.map((c) => c.arguments[0]), [[[GAME, 'img/pictures/a.png'], [GAME, 'img/pictures/b.png']]]);
});
// ============================================================================
// Люди рядом с владельцем: вход, права, лимиты. Выключатель учётных записей закрыт, поэтому строки в users — напрямую
// ============================================================================
const bcrypt = require('bcrypt');
const access = require('./src/utils/access.js');
const { forgetLoginAttempts } = require('./src/routes/auth.js');
async function addUser(name, password, { mustChange = 0, empty = false } = {}) {
    const id = `u${require('crypto').randomBytes(8).toString('hex')}`;
    await dbService.get().run('INSERT INTO users (id, name, pass_hash, must_change, created_at) VALUES (?, ?, ?, ?, ?)', [id, name, empty ? '' : await bcrypt.hash(password, 4), mustChange, Date.now()]);
    return id;
}
const loginAs = (username, password) => call('POST', '/api/login', { json: { username, password }, auth: false });
const withCookie = (value) => ({ headers: { cookie: `${COOKIE}=${value}` }, auth: false });
const dropUsers = async () => {
    await dbService.get().run('DELETE FROM sessions WHERE user_id != ?', ['owner']);
    await dbService.get().run('DELETE FROM users');
    await dbService.get().run('DELETE FROM user_game_access');
    await dbService.get().run('DELETE FROM user_requests');
    // В программе выключатель включён; тест «выключенный» ставит false сам, а следующим тестам нужен прежний
    access.flags.accountsOn = true;
    forgetLoginAttempts();
};
test('люди: вход по имени, /me, пустой хэш не пускает, /users молчит, пока учётные записи выключены', async (t) => {
    t.after(dropUsers);
    // Выключатель в программе включён; эта проверка — про выключенный, как на установке, где его отключили
    access.flags.accountsOn = false;
    assert.strictEqual((await call('GET', '/api/me')).data.shared, false, 'людей нет — страница ничего не показывает и не сбрасывает');
    await addUser('Anna', 'anna-pass-1');
    await addUser('Empty', '', { empty: true });
    const owner = await call('GET', '/api/me');
    assert.deepStrictEqual(owner.data, { id: 'owner', name: USER, isOwner: true, mustChange: false, shared: true, avatar: null, role: 'owner', rights: { request: true, download: true, upload: true, view: true }, pin: false, others: { name: '', fallback: '#1', share: '', visible: true, showGame: false, hidden: [] } });
    assert.strictEqual((await call('GET', '/api/me', { auth: false })).status, 401);

    const ok = await loginAs('anna', 'anna-pass-1');
    assert.strictEqual(ok.status, 200);
    assert.deepStrictEqual(ok.data, { success: true }, 'у владельца и у человека ответ входа одинаковый');
    const anna = cookieFrom(ok).value;
    const me = await call('GET', '/api/me', withCookie(anna));
    assert.deepStrictEqual([me.data.name, me.data.isOwner, me.data.mustChange, me.data.shared], ['Anna', false, false, true], 'имя — как записано, вход — без учёта регистра');

    assert.strictEqual((await loginAs(' Anna ', 'anna-pass-1')).status, 200, 'пробелы по краям имени не мешают');
    const bad = await loginAs('Anna', 'wrong');
    const nobody = await loginAs('Nobody', 'anna-pass-1');
    assert.deepStrictEqual([bad.status, nobody.status], [401, 401]);
    assert.deepStrictEqual(bad.data, nobody.data, 'ответ не выдаёт, есть ли такое имя');
    for (const pass of ['', 'x', ' ']) assert.strictEqual((await loginAs('Empty', pass)).status, 401, 'пустой хэш пароль не принимает');
    assert.strictEqual((await loginAs(USER, 'anna-pass-1')).status, 401, 'пароль человека к владельцу не подходит');
    assert.strictEqual((await loginAs({ $ne: '' }, 'x')).status, 401);

    // Выключатель закрыт: владелец получает то же, что у любого неизвестного адреса; человек — отказ по правам
    const before = (await dbService.get().get('SELECT COUNT(*) AS n FROM users')).n;
    assert.strictEqual((await call('POST', '/api/users', { json: { name: 'Boris', password: 'temp-pass' } })).status, 404);
    assert.strictEqual((await call('GET', '/api/users')).status, 404);
    assert.strictEqual((await call('POST', '/api/users', { ...withCookie(anna), json: { name: 'Boris', password: 'temp-pass' } })).data.reason, 'owner-only');
    assert.strictEqual((await dbService.get().get('SELECT COUNT(*) AS n FROM users')).n, before, 'людей не прибавилось');
});
test('люди: владелец заводит человека, временный пароль заставляет выбрать свой, сброс запирает', async (t) => {
    t.after(dropUsers);
    access.flags.accountsOn = true;
    const post = (json, extra = {}) => call('POST', '/api/users', { json, ...extra });
    assert.strictEqual((await post({ name: 'x'.repeat(41), password: 'temp-pass' })).status, 400);
    assert.strictEqual((await post({ name: '  ', password: 'temp-pass' })).status, 400);
    assert.strictEqual((await post({ name: 'Boris', password: '12' })).status, 400);
    assert.strictEqual((await post({ name: USER.toUpperCase(), password: 'temp-pass' })).status, 409, 'логин владельца занят');
    // Окно старой куки закрывается с первым человеком
    dbService.legacyUntil = Date.now() + 60e3;
    const made = await post({ name: 'Boris', password: 'temp-pass' });
    assert.strictEqual(made.status, 200);
    assert.deepStrictEqual([made.data.name, made.data.mustChange], ['Boris', true]);
    assert.strictEqual(dbService.legacyOpen(), false);
    assert.strictEqual((await post({ name: 'BORIS', password: 'temp-pass' })).status, 409);
    assert.deepStrictEqual((await call('GET', '/api/users')).data.map((u) => [u.name, u.mustChange, u.noPassword]), [[USER, false, false], ['Boris', true, false]], 'главный администратор — первой строкой');
    assert.strictEqual((await dbService.get().get('SELECT pass_hash FROM users')).pass_hash.startsWith('$2'), true);
    // Запись из копии: хэша нет — список так и говорит, владельцу остаётся задать временный пароль
    await addUser('Restored', '', { empty: true });
    assert.deepStrictEqual((await call('GET', '/api/users')).data.map((u) => [u.name, u.noPassword]), [[USER, false], ['Boris', false], ['Restored', true]]);
    await dbService.get().run("DELETE FROM users WHERE name = 'Restored'");

    const first = await loginAs('Boris', 'temp-pass');
    assert.deepStrictEqual(first.data, { success: true, mustChange: true });
    const boris = cookieFrom(first).value;
    // Пока пароль не выбран — только /me и смена пароля
    const games = await call('GET', '/api/games', withCookie(boris));
    assert.deepStrictEqual([games.status, games.data.reason], [403, 'must-change']);
    assert.strictEqual((await call('GET', '/api/me', withCookie(boris))).data.mustChange, true);
    assert.strictEqual((await call('POST', '/api/account/password', { ...withCookie(boris), json: { current: 'nope', next: 'boris-pass-1' } })).status, 401);
    const other = cookieFrom(await loginAs('Boris', 'temp-pass')).value;
    const changed = await call('POST', '/api/account/password', { ...withCookie(boris), json: { current: 'temp-pass', next: 'boris-pass-1' } });
    assert.deepStrictEqual([changed.status, changed.data.otherDevicesSignedOut], [200, true]);
    assert.strictEqual((await call('GET', '/api/games', withCookie(boris))).status, 200, 'это устройство осталось');
    assert.strictEqual((await call('GET', '/api/games', withCookie(other))).status, 401, 'другое вышло');
    assert.strictEqual((await loginAs('Boris', 'temp-pass')).status, 401);
    assert.strictEqual(dbService.legacyOpen(), false, 'смена пароля человека окно не трогает, оно уже закрыто');

    // Сброс владельцем: входы стёрты, пароль временный
    const id = made.data.id;
    assert.strictEqual((await call('POST', `/api/users/${id}/password`, { ...withCookie(boris), json: { password: 'again-pass' } })).data.reason, 'owner-only');
    assert.strictEqual((await call('POST', '/api/users/nope/password', { json: { password: 'again-pass' } })).status, 404);
    assert.strictEqual((await call('POST', `/api/users/${id}/password`, { json: { password: 'x' } })).status, 400);
    assert.strictEqual((await call('POST', `/api/users/${id}/password`, { json: { password: 'again-pass' } })).status, 200);
    assert.strictEqual((await call('GET', '/api/games', withCookie(boris))).status, 401);
    assert.strictEqual((await loginAs('Boris', 'boris-pass-1')).status, 401);
    assert.strictEqual((await loginAs('Boris', 'again-pass')).data.mustChange, true);
    // Сброс пароля запись не убирает
    assert.strictEqual((await dbService.get().get('SELECT COUNT(*) AS n FROM users')).n, 1);
});
// Что человеку можно — по таблице прав плана. Всё остальное за замком — владельцу
const USER_MAY = `GET /api/games/|GET /api/play-days|POST /api/games/lists/change|GET /api/games/:id/translation|GET /api/games/:id/theme|POST /api/games/:id/meta
GET /api/saves/export/:id|POST /api/saves/import/:id|GET /api/saves/found/:id|POST /api/saves/found/:id/take|POST /api/saves/found/:id/skip|GET /api/saves/history/:id|GET /api/saves/shot/:id|POST /api/saves/history/:id/restore|GET /api/saves/:gameId|POST /api/saves/:gameId/:key|DELETE /api/saves/:gameId/:key
GET /api/marks/:id|GET /api/marks/:id/:mark/thumb|GET /api/marks/:id/:mark/shot|POST /api/marks/:id/:mark/keep|POST /api/marks/:id/remove|POST /api/marks/:id/restore|PATCH /api/marks/:id/:mark|DELETE /api/marks/:id/:mark
GET /api/journal/:id|GET /api/journal/:id/lines|GET /api/journal/:id/room|GET /api/journal/:id/unseen|GET /api/journal/:id/endings|GET /api/journal/:id/choices|GET /api/journal/:id/friends|GET /api/journal/:id/choices/friends|GET /api/journal/:id/:entry/thumb
GET /api/wishlist/|POST /api/wishlist/|DELETE /api/wishlist/|POST /api/errors/:id|GET /api/favorites|PUT /api/favorites|DELETE /api/favorites|PUT /api/gallery/:id/look
POST /api/account/name|PUT /api/account/avatar|DELETE /api/account/avatar|GET /api/avatars/:id
GET /api/account/others|PUT /api/account/others|PUT /api/account/others/games/:id|PUT /api/account/blocks/:id|DELETE /api/account/blocks/:id
GET /api/friendmail/people|GET /api/friendmail/sent|POST /api/friendmail/recommend|DELETE /api/friendmail/recommend|POST /api/friendmail/recommend/:item/answer|GET /api/friendmail/inbox|POST /api/friendmail/picture|DELETE /api/friendmail/picture/:item|POST /api/friendmail/seen|GET /api/friendmail/picture/:item/thumb|GET /api/friendmail/picture/:item/full|GET /api/map-notes/mine|DELETE /api/map-notes/mine
GET /api/gallery/:id|GET /api/gallery/:id/tags|GET /api/gallery/:id/inside|GET /api/gallery/:id/picks|GET /api/gallery/:id/thumb|GET /api/gallery/:id/image
GET /api/gallery/:id/video|GET /api/gallery/:id/sounds|GET /api/gallery/:id/cast|GET /api/gallery/:id/scene|GET /api/gallery/:id/audio|GET /api/gallery/:id/spine|GET /api/gallery/:id/rig-frame|GET /api/gallery/:id/rig-cover|GET /api/gallery/:id/raw|GET /api/gallery/:id/work|POST /api/gallery/:id/frames
GET /api/recommend/modes|GET /api/recommend/library
GET /api/pictures/broken|GET /api/pictures/search|GET /api/pictures/similar|POST /api/pictures/by-image|GET /api/pictures/games|GET /api/pictures/tags|GET /api/pictures/feed|GET /api/pictures/status|GET /api/lines/search|GET /api/scenes|POST /api/play/:id|POST /api/play/:id/trouble
GET /api/gallery/:id/titles|GET /api/gallery/:id/unlock|GET /api/games/:id/about|GET /api/recap/:id
GET /api/people/:id|GET /api/people/:id/face|GET /api/people/:id/pic/:hash|GET /api/people/:id/ready|GET /api/people/:id/recent|GET /api/people/:id/:pid/scenes|GET /api/ask/:id/price|POST /api/ask/:id
GET /api/library-search/|POST /api/library-search/
GET /api/gallery/:id/film|POST /api/pictures/drift
GET /api/taste|PUT /api/taste|DELETE /api/taste|POST /api/taste/mark
GET /api/hide-tags/|GET /api/hide-tags/suggest|POST /api/hide-tags/
GET /api/handoff/now|POST /api/handoff/now|POST /api/handoff/take|POST /api/handoff/ready|GET /api/game-trouble/:game
GET /api/itch/game|GET /api/itch/latest|GET /api/itch/meta|GET /api/tag-cats`
    .split(/[\n|]/).filter(Boolean);
// Все маршруты за замком — из самого приложения: добавленный завтра маршрут попадёт сюда без правки теста
function routesBehindGate() {
    const mountOf = (layer) => {
        if (layer.regexp.fast_slash) return '';
        return layer.regexp.source.replace('^\\/', '/').replace(/\\\/\?\(\?=\\\/\|\$\)\$?$/, '').replace(/\\\//g, '/').replace(/\(\?:\(\[\^\\\/\]\+\?\)\)/g, ':p');
    };
    const out = [];
    const walk = (stack, prefix) => {
        for (const layer of stack) {
            if (layer.route) for (const m of Object.keys(layer.route.methods)) out.push({ method: m.toUpperCase(), path: prefix + layer.route.path });
            else if (layer.name === 'router' && layer.handle.stack) walk(layer.handle.stack, prefix + mountOf(layer));
        }
    };
    const stack = app._router.stack;
    const at = stack.findIndex((l) => l.handle === access.gate);
    assert.ok(at > 0, 'замок прав стоит в приложении');
    walk(stack.slice(at + 1), '');
    return out.filter((r) => r.path !== '*');
}
test('права: закрытый список — загрузки, убранные сайты и заявки человеку не открываются', () => {
    // Список закрытый: кто-то вернёт маршрут в таблицу — тест скажет сразу
    for (const [method, p] of [
        ['POST', '/downloads'], ['DELETE', '/downloads'], ['GET', '/itch/downloads'], ['POST', '/itch/downloads'],
        ['GET', '/catalog/latest'], ['GET', '/requests'], ['POST', '/requests'], ['GET', '/recommend/sites'],
    ]) assert.strictEqual(access.userMay(method, p), false, `${method} ${p}`);
    assert.strictEqual(access.userMay('GET', '/downloads'), false, 'без права просмотра — закрыто');
    assert.strictEqual(access.userMay('GET', '/downloads', { rights: { view: true } }), true, 'ход загрузок — только с правом просмотра');
    assert.strictEqual(access.userMay('POST', '/downloads', { rights: { view: true, download: true, upload: true } }), false, 'и с правами POST закрыт');
});
test('права: каждый маршрут за замком, которого нет в списке, человеку отвечает 403, а список — ровно по таблице', async (t) => {
    t.after(dropUsers);
    await addUser('Carl', 'carl-pass-1');
    const carl = cookieFrom(await loginAs('Carl', 'carl-pass-1')).value;
    const routes = routesBehindGate();
    assert.ok(routes.length > 150, `маршрутов нашлось ${routes.length}`);
    const concrete = (p) => p.replace(/:[A-Za-z]+/g, 'x').replace(/^\/api/, '');
    const allowed = routes.filter((r) => access.userMay(r.method, concrete(r.path))).map((r) => `${r.method} ${r.path}`);
    assert.deepStrictEqual([...allowed].sort(), [...USER_MAY].sort());
    for (const r of routes) {
        if (allowed.includes(`${r.method} ${r.path}`)) continue;
        const res = await call(r.method, `/api${concrete(r.path)}`, { ...withCookie(carl), json: r.method === 'GET' ? undefined : {} });
        assert.deepStrictEqual([res.status, res.data?.reason], [403, 'owner-only'], `${r.method} ${r.path}`);
    }
    // Владельцу замок не мешает
    assert.strictEqual((await call('GET', '/api/settings')).status, 200);
    assert.strictEqual((await call('GET', '/api/settings', withCookie(carl))).status, 403);
    // «Всегда запрещено» в Настройках — тоже только владельцу, и без отпечатков
    const builtin = await call('GET', '/api/settings/blocked/builtin');
    assert.strictEqual(builtin.status, 200);
    assert.strictEqual(builtin.headers['cache-control'], 'no-store');
    assert.ok(builtin.data.groups.length && Array.isArray(builtin.data.genres) && builtin.data.hidden > 0);
    assert.ok(!/[0-9a-f]{64}/.test(JSON.stringify(builtin.data)), 'отпечатки не уходят');
    assert.deepStrictEqual([(await call('GET', '/api/settings/blocked/builtin', withCookie(carl))).status, (await call('GET', '/api/settings/blocked/builtin', withCookie(carl))).data?.reason], [403, 'owner-only']);

    // Что Express сопоставил бы с тем же маршрутом, а список не пропустит
    for (const [method, p] of [
        ['GET', '/pictures/hidden'], ['GET', '/PICTURES/Hidden'], ['GET', '/pictures/hidden/'], ['GET', '/pictures/queue'], ['GET', '/PICTURES/Queue/'], ['GET', '/downloads'], ['GET', '/Downloads/'],
        ['GET', '/games/x/lookup'], ['GET', '/games/x/guides/translate'], ['GET', '/saves/../settings'], ['GET', '/saves/./x'], ['GET', '/games/x/../settings'],
        ['POST', '/games/x/edit'], ['GET', '/itch/downloads'], ['GET', '/recommend/chips'], ['POST', '/recommend/dismiss'], ['PUT', '/gallery/x/rig-cover'],
        ['OPTIONS', '/games'], ['TRACE', '/games'], ['GET', '/'],
        ['PATCH', '/users/x'], ['POST', '/users/x/state'], ['PUT', '/users/x/avatar'], ['DELETE', '/users/x/avatar'], ['GET', '/avatars/x/y'], ['GET', '/avatars/..'],
        ['GET', '/account/name'], ['POST', '/account/avatar'], ['PATCH', '/account/name'],
    ]) assert.strictEqual(access.userMay(method, p), false, `${method} ${p}`);
    assert.strictEqual(access.userMay('POST', '/account/name', { mustChange: true }), false, 'имя меняют после первого пароля');
    assert.strictEqual(access.userMay('HEAD', '/games'), true, 'HEAD — как GET');
    assert.strictEqual(access.userMay('GET', '/games', { mustChange: true }), false);
    assert.strictEqual(access.userMay('GET', '/me', { mustChange: true }), true);
});
test('лимиты: вошедших считаем по человеку, а не по адресу', async (t) => {
    t.after(dropUsers);
    await addUser('Dina', 'dina-pass-1');
    const dina = cookieFrom(await loginAs('Dina', 'dina-pass-1')).value;
    const left = (res) => Number(res.headers['x-ratelimit-remaining']);
    // Окно лимита — 60 с с первого запроса; смена окна посреди теста сбросила бы счёт владельца, поэтому
    // сравниваем «до» и «после»: за три запроса счёт должен упасть на три, если окно то же (иначе — повторяем)
    let before = 0;
    let owner = 0;
    for (let tries = 0; tries < 3; tries++) {
        before = left(await call('GET', '/api/me'));
        for (let i = 0; i < 2; i++) await call('GET', '/api/me');
        owner = left(await call('GET', '/api/me'));
        if (owner <= before - 3) break;
    }
    const first = left(await call('GET', '/api/me', withCookie(dina)));
    assert.ok(owner <= before - 3, `у владельца потрачено: было ${before}, стало ${owner}`);
    assert.strictEqual(first, Number(process.env.API_RATE_LIMIT) - 1, 'у человека свой счёт с адреса того же владельца');
});
test('лимиты: лица и картинки людей «Кто есть кто» лимит запросов не тратят — их до сорока на список, как картинок галереи', async () => {
    const left = (res) => Number(res.headers['x-ratelimit-remaining']);
    const GAME = 'NoSuchGame';
    // Окно лимита — 60 с; сменилось посреди теста — счёт начался заново (после больше, чем до), повторяем
    let before = 0;
    let after = 0;
    for (let tries = 0; tries < 3; tries++) {
        before = left(await call('GET', '/api/me'));
        for (let i = 0; i < 5; i++) {
            const pic = await call('GET', `/api/people/${GAME}/pic/${'ab'.repeat(10)}`);
            const face = await call('GET', `/api/people/${GAME}/face?f=Actor1`);
            assert.strictEqual(pic.headers['x-ratelimit-remaining'], undefined, 'картинка человека — вне лимита');
            assert.strictEqual(face.headers['x-ratelimit-remaining'], undefined, 'лист лиц — вне лимита');
        }
        after = left(await call('GET', '/api/me'));
        if (after <= before) break;
    }
    assert.strictEqual(after, before - 1, `за десять картинок счёт не тронут: было ${before}, стало ${after}`);
    // Сами люди, правка и описание — в лимите
    assert.notStrictEqual((await call('GET', `/api/people/${GAME}`)).headers['x-ratelimit-remaining'], undefined);
});
test('замок по PIN: 4–8 цифр, хэш наружу не выходит, смена — с прежним; 10 неверных закрывают вход; «забыл PIN» и сброс пароля его стирают', async (t) => {
    t.after(dropUsers);
    t.after(() => dbService.get().run("DELETE FROM settings WHERE key = 'owner_pin'"));
    forgetLoginAttempts();
    const id = await addUser('Pina', 'pina-pass-1');
    let pina = cookieFrom(await loginAs('Pina', 'pina-pass-1')).value;
    const as = (method, url, json) => call(method, url, { ...withCookie(pina), json });
    const hashOf = async () => (await dbService.get().get('SELECT pin_hash AS h FROM users WHERE id = ?', [id])).h;

    assert.strictEqual((await call('POST', '/api/lock/verify', { json: { pin: '2468' }, auth: false })).status, 401, 'без входа — нет');
    assert.strictEqual((await call('POST', '/api/lock/pin', { json: { pin: '2468' }, auth: false })).status, 401);
    assert.strictEqual((await as('GET', '/api/me')).data.pin, false);
    assert.strictEqual((await as('POST', '/api/lock/verify', { pin: '2468' })).data.reason, 'pin-none', 'PIN не задан — сверять не с чем');
    for (const bad of ['123', '123456789', '12a4', ' 1234', 1234, null]) {
        const res = await as('POST', '/api/lock/pin', { pin: bad });
        assert.deepStrictEqual([res.status, res.data.reason], [400, 'pin-form'], String(bad));
    }
    assert.strictEqual(await hashOf(), '');
    forgetLoginAttempts();

    const set = await as('POST', '/api/lock/pin', { pin: '2468' });
    assert.deepStrictEqual([set.status, set.data], [200, { success: true, pin: true }]);
    const hash = await hashOf();
    assert.match(hash, /^\$2[aby]\$/, 'в базе — хэш с солью, не сам PIN');
    const me = await as('GET', '/api/me');
    assert.strictEqual(me.data.pin, true);
    // Хэша нет ни в одном ответе: ни человеку, ни владельцу в списке людей
    const people = await call('GET', '/api/users');
    assert.strictEqual(people.status, 200);
    for (const res of [set, me, people, await as('POST', '/api/lock/verify', { pin: '2468' })]) assert.ok(!res.raw.toString().includes(hash) && !/pin_hash/.test(res.raw.toString()));

    assert.deepStrictEqual((await as('POST', '/api/lock/verify', { pin: '2468' })).data, { success: true });
    const wrong = await as('POST', '/api/lock/verify', { pin: '0000' });
    assert.deepStrictEqual([wrong.status, wrong.data.reason, wrong.data.left], [403, 'pin-wrong', 9]);
    assert.strictEqual((await as('POST', '/api/lock/verify', { pin: { $ne: '' } })).data.left, 8, 'не строка — тоже неверный');
    // Верный PIN начинает счёт заново: считаются неверные подряд
    assert.strictEqual((await as('POST', '/api/lock/verify', { pin: '2468' })).status, 200);
    assert.strictEqual((await as('POST', '/api/lock/verify', { pin: '0000' })).data.left, 9);
    // Сменить и убрать — только с прежним
    assert.strictEqual((await as('POST', '/api/lock/pin', { pin: '1357' })).data.reason, 'pin-wrong');
    assert.strictEqual((await as('POST', '/api/lock/pin', { pin: '1357', current: '9999' })).data.reason, 'pin-wrong');
    assert.strictEqual((await as('DELETE', '/api/lock/pin', { current: '9999' })).data.reason, 'pin-wrong');
    assert.strictEqual(await hashOf(), hash, 'неверный прежний ничего не меняет');
    assert.strictEqual((await as('POST', '/api/lock/pin', { pin: '13570', current: '2468' })).status, 200);
    assert.strictEqual((await as('POST', '/api/lock/verify', { pin: '2468' })).status, 403, 'прежний больше не подходит');
    assert.strictEqual((await as('POST', '/api/lock/verify', { pin: '13570' })).status, 200);

    // У владельца свой PIN (строки в users у него нет): PIN человека к нему не подходит и наоборот
    assert.strictEqual((await call('GET', '/api/me')).data.pin, false);
    assert.strictEqual((await call('POST', '/api/lock/pin', { json: { pin: '864200' } })).status, 200);
    assert.strictEqual((await call('GET', '/api/me')).data.pin, true);
    assert.match((await dbService.get().get("SELECT value FROM settings WHERE key = 'owner_pin'")).value, /^\$2[aby]\$/);
    assert.strictEqual((await call('POST', '/api/lock/verify', { json: { pin: '13570' } })).status, 403);
    assert.strictEqual((await call('POST', '/api/lock/verify', { json: { pin: '864200' } })).status, 200);
    assert.ok(require('./src/routes/backup.js').PRIVATE_SETTINGS.includes('owner_pin'), 'в копию PIN владельца не идёт');
    assert.strictEqual((await call('DELETE', '/api/lock/pin', { json: { current: '864200' } })).data.pin, false);
    assert.strictEqual((await call('GET', '/api/me')).data.pin, false);

    // Десять неверных подряд: вход этого устройства закрыт, остальные — нет
    forgetLoginAttempts();
    const phone = cookieFrom(await loginAs('Pina', 'pina-pass-1')).value;
    let last;
    for (let i = 0; i < 9; i++) {
        last = await as('POST', '/api/lock/verify', { pin: `77${10 + i}` });
        assert.deepStrictEqual([last.status, last.data.left], [403, 9 - i]);
    }
    last = await as('POST', '/api/lock/verify', { pin: '0001' });
    assert.deepStrictEqual([last.status, last.data.reason], [401, 'pin-signed-out']);
    assert.strictEqual(cookieFrom(last).value, '', 'кука стёрта');
    assert.strictEqual((await as('GET', '/api/me')).status, 401, 'нужен пароль');
    assert.strictEqual((await call('GET', '/api/me', withCookie(phone))).status, 200, 'другое устройство человека осталось во входе');
    assert.strictEqual((await call('GET', '/api/games')).status, 200, 'владельца это не касается');
    // Вошёл паролем — PIN прежний и ждать 15 минут не надо
    pina = cookieFrom(await loginAs('Pina', 'pina-pass-1')).value;
    assert.strictEqual((await as('GET', '/api/me')).data.pin, true);
    assert.strictEqual((await as('POST', '/api/lock/verify', { pin: '13570' })).status, 200);

    // «Забыли PIN»: вход с паролем и отметкой стирает PIN; с неверным паролем — нет
    assert.strictEqual((await call('POST', '/api/login', { json: { username: 'Pina', password: 'nope', forgetPin: true }, auth: false })).status, 401);
    assert.notStrictEqual(await hashOf(), '');
    assert.strictEqual((await call('POST', '/api/login', { json: { username: 'Pina', password: 'pina-pass-1', forgetPin: true }, auth: false })).status, 200);
    assert.strictEqual(await hashOf(), '');
    assert.strictEqual((await as('GET', '/api/me')).data.pin, false);

    // Сброс пароля владельцем — тоже; с временным паролем PIN не задать
    assert.strictEqual((await as('POST', '/api/lock/pin', { pin: '4321' })).status, 200);
    assert.strictEqual((await call('POST', `/api/users/${id}/password`, { json: { password: 'temp-pass-9' } })).status, 200);
    assert.strictEqual(await hashOf(), '');
    pina = cookieFrom(await loginAs('Pina', 'temp-pass-9')).value;
    assert.strictEqual((await as('POST', '/api/lock/pin', { pin: '4321' })).data.reason, 'must-change');
});
test('вход: одна семья за одним адресом — запертое имя не запирает остальных, а перебор имён упирается в общий лимит адреса', async (t) => {
    t.after(dropUsers);
    forgetLoginAttempts();
    await addUser('Eva', 'eva-pass-1');
    await addUser('Fred', 'fred-pass-1');
    let last;
    for (let i = 0; i < 11; i++) last = await loginAs('Eva', `wrong-${i}`);
    assert.strictEqual(last.status, 429);
    assert.strictEqual((await loginAs('EVA', 'eva-pass-1')).status, 429, 'то же имя в другом регистре — та же корзина');
    assert.strictEqual((await loginAs('Fred', 'fred-pass-1')).status, 200, 'другое имя с того же адреса входит');
    assert.strictEqual((await loginAs(USER, PASS)).status, 200, 'владелец тоже');
    // Перебор разных имён: каждое по разу, зато на адрес — не больше ста неудач
    for (let i = 0; i < 100; i++) last = await loginAs(`guess-${i}`, 'x');
    assert.strictEqual(last.status, 429);
    assert.strictEqual((await loginAs('Fred', 'fred-pass-1')).status, 429, 'адрес выбрал свой лимит');
    forgetLoginAttempts();
    assert.strictEqual((await loginAs('Fred', 'fred-pass-1')).status, 200, 'сброс из консоли снимает оба лимита');
});
test('файлы: «..» не доходит до сейвов, снимок сейва отдаёт только /api/saves, обложки из _media на месте', async (t) => {
    const shot = path.join(root, '_saves', GAME, 'shot.png');
    fs.mkdirSync(path.dirname(shot), { recursive: true });
    fs.writeFileSync(shot, PNG);
    t.after(() => fs.rmSync(path.join(root, '_saves'), { recursive: true, force: true }));
    await addUser('Gleb', 'gleb-pass-1');
    t.after(dropUsers);
    const gleb = cookieFrom(await loginAs('Gleb', 'gleb-pass-1')).value;
    for (const p of [
        `/_saves/${GAME}/shot.png`, `/${GAME}/../_saves/${GAME}/shot.png`, `/${GAME}/%2e%2e/_saves/${GAME}/shot.png`,
        `/${GAME}/..%2f_saves/${GAME}/shot.png`, `/x/../${GAME}/../_saves/${GAME}/shot.png`, `/_media/../_saves/${GAME}/shot.png`,
    ]) {
        for (const who of [{}, withCookie(gleb)]) {
            const res = await call('GET', p, who);
            assert.strictEqual(res.status, 403, p);
            assert.ok(!res.raw.equals(PNG), p);
        }
    }
    assert.strictEqual((await call('GET', `/_media/${GAME}/cover-0123456789.png`)).raw.equals(PNG), true);
    assert.strictEqual((await call('GET', `/_media/${GAME}/cover-0123456789.png`, withCookie(gleb))).raw.equals(PNG), true, 'обложка — и человеку');
});
// Последним: после него вход заблокирован на 15 минут
test('подбор пароля: после 10 неудач вход закрыт, даже с верным паролем', async () => {
    let last;
    for (let i = 0; i < 12; i++) last = await login(`wrong-${i}`);
    assert.strictEqual(last.status, 429);
    assert.strictEqual((await login()).status, 429, 'и верный пароль ждёт');
    assert.strictEqual((await call('GET', '/api/games')).status, 200, 'уже вошедших лимит не касается');
});
function hasSevenZip() {
    return (process.env.PATH || '').split(path.delimiter).some((dir) => fs.existsSync(path.join(dir, '7zz')));
}
test('галерея: ролик отдаётся файлом с перемоткой (Range); чужие пути и картинки под видом ролика — 404', async () => {
    const www = path.join(root, GAME, 'www');
    fs.mkdirSync(path.join(www, 'img', 'pictures'), { recursive: true });
    fs.mkdirSync(path.join(www, 'movies'), { recursive: true });
    fs.writeFileSync(path.join(www, 'movies', 'opening.webm'), Buffer.from('0123456789abcdefghij'));
    fs.writeFileSync(path.join(www, 'img', 'pictures', 'cg.png'), PNG);
    // Оглавление — сразу, без опроса: сотня запросов подряд упёрлась бы в ограничитель запросов API
    const gallery = require('./src/services/gallery.js');
    await gallery.forget(GAME);
    await gallery.build(GAME).promise;
    const state = (await call('GET', `/api/gallery/${GAME}`)).data;
    assert.ok(state.albums.some((a) => a.kind === 'video' && a.files.includes('movies/opening.webm')));

    const url = (f) => `/api/gallery/${GAME}/video?f=${encodeURIComponent(f)}`;
    const whole = await call('GET', url('movies/opening.webm'));
    assert.deepStrictEqual([whole.status, whole.headers['content-type'], whole.raw.length], [200, 'video/webm', 20]);
    const part = await call('GET', url('movies/opening.webm'), { headers: { range: 'bytes=0-9' } });
    assert.deepStrictEqual([part.status, part.raw.toString()], [206, '0123456789'], 'перемотка — кусками');
    for (const bad of ['../www/data/System.json', 'data/System.json', 'img/pictures/cg.png', 'movies/none.webm']) {
        assert.strictEqual((await call('GET', url(bad))).status, 404, bad);
    }
    assert.strictEqual((await call('GET', `/api/gallery/${GAME}/image?f=${encodeURIComponent('movies/opening.webm')}`)).status, 404, 'ролик картинкой не отдаём');

    // Избранное: только файл из оглавления галереи; одним списком и по игре; игра в корзине — её избранного не видно
    const fav = (json) => call('PUT', '/api/favorites', { json });
    assert.strictEqual((await fav({ game: GAME, file: '../www/data/System.json', kind: 'cg' })).status, 400);
    assert.strictEqual((await fav({ game: '../x', file: 'img/pictures/cg.png' })).status, 400);
    assert.strictEqual((await fav({ game: GAME, file: 'movies/opening.webm', kind: 'video' })).status, 200);
    assert.strictEqual((await fav({ game: GAME, file: 'img/pictures/cg.png', kind: 'нечто' })).status, 200);
    let favs = (await call('GET', '/api/favorites')).data;
    assert.deepStrictEqual(favs.map((f) => [f.game, f.file, f.kind]).sort(), [[GAME, 'img/pictures/cg.png', ''], [GAME, 'movies/opening.webm', 'video']]);
    assert.strictEqual((await call('GET', `/api/favorites?game=${GAME}`)).data.length, 2);
    assert.strictEqual((await call('GET', '/api/favorites?game=..')).status, 400);
    // Анимация целиком: кадры — из оглавления, первый — сам файл; темп — в разумных пределах
    for (const frames of [['img/pictures/cg.png', '../www/data/System.json'], ['movies/opening.webm', 'img/pictures/cg.png'], ['img/pictures/cg.png'], 'img/pictures/cg.png']) {
        assert.strictEqual((await fav({ game: GAME, file: 'img/pictures/cg.png', kind: 'animation', frames, fps: 12 })).status, 400, JSON.stringify(frames));
    }
    assert.strictEqual((await fav({ game: GAME, file: 'img/pictures/cg.png', kind: 'animation', frames: ['img/pictures/cg.png', 'movies/opening.webm'], fps: 500 })).status, 200);
    const anim = (await call('GET', `/api/favorites?game=${GAME}`)).data.find((f) => f.file === 'img/pictures/cg.png');
    assert.deepStrictEqual([anim.kind, anim.frames, anim.fps], ['animation', ['img/pictures/cg.png', 'movies/opening.webm'], 60]);
    assert.ok(!('anim' in anim), 'столбец как есть не отдаём');
    assert.strictEqual((await fav({ game: GAME, file: 'img/pictures/cg.png', kind: 'cg' })).status, 200);
    assert.strictEqual((await call('GET', `/api/favorites?game=${GAME}`)).data.find((f) => f.file === 'img/pictures/cg.png').frames.length, 2, 'тот же файл одной картинкой анимацию не стирает');
    await dbService.get().run("UPDATE games SET id = 'Gone' WHERE id = ?", [GAME]);
    assert.deepStrictEqual((await call('GET', '/api/favorites')).data, [], 'игры нет в библиотеке — и избранного её не видно');
    await dbService.get().run("UPDATE games SET id = ? WHERE id = 'Gone'", [GAME]);
    assert.strictEqual((await call('DELETE', `/api/favorites?game=${GAME}&f=${encodeURIComponent('img/pictures/cg.png')}`)).status, 200);
    favs = (await call('GET', '/api/favorites')).data;
    assert.deepStrictEqual(favs.map((f) => f.file), ['movies/opening.webm']);
    // Склейки, которой после пересборки нет в оглавлении, не видно, но запись не стёрта
    await dbService.get().run('INSERT INTO gallery_favorites (game_id, file, kind, at) VALUES (?, ?, ?, ?)', [GAME, '@cg/0123456789abcdef0123', 'cg', 1]);
    assert.deepStrictEqual((await call('GET', '/api/favorites')).data.map((f) => f.file), ['movies/opening.webm']);
    assert.ok(await dbService.get().get('SELECT 1 FROM gallery_favorites WHERE file = ?', ['@cg/0123456789abcdef0123']));
    await dbService.get().run('DELETE FROM gallery_favorites WHERE file = ?', ['@cg/0123456789abcdef0123']);
    // Без входа — нет
    assert.strictEqual((await call('GET', '/api/favorites', { auth: false })).status, 401);
});
test('избранное: склейка сменила адрес после пересборки — сердечко на новом адресе одной плиткой, кадры анимации тоже; запись прежняя; снять — снять и её', async (t) => {
    const gallery = require('./src/services/gallery.js');
    const OLD = '@cg/0123456789abcdef0123', NEW = '@cg/abcdef0123456789abcd', LOST = '@cg/ffffffffffffffffffff';
    const OLDA = '@cg/aaaaaaaaaaaaaaaaaaaa', NEWA = '@cg/bbbbbbbbbbbbbbbbbbbb';
    // В оглавлении — только новые адреса; переезды — как их записала бы сборка (gallery.js, writeMoved)
    t.mock.method(gallery, 'knows', async (id, rel) => (id !== GAME || !rel.startsWith('@cg/') ? null : rel === NEW || rel === NEWA));
    fs.mkdirSync(path.dirname(gallery.movedPath(GAME)), { recursive: true });
    fs.writeFileSync(gallery.movedPath(GAME), JSON.stringify({ [OLD.slice(4)]: NEW.slice(4), [OLDA.slice(4)]: NEWA.slice(4), [LOST.slice(4)]: 'cccccccccccccccccccc' }));
    // Переезды помнятся до новой сборки; здесь файл подложен без неё
    gallery.movedMemo?.delete(GAME);
    t.after(() => { fs.rmSync(gallery.movedPath(GAME), { force: true }); gallery.movedMemo?.delete(GAME); });
    const db = dbService.get();
    await db.run(`INSERT INTO gallery_favorites (game_id, file, kind, at, anim) VALUES (?, ?, 'animation', 4, ?), (?, ?, 'cg', 3, ''), (?, ?, 'cg', 2, ''), (?, ?, 'cg', 1, '')`,
        [GAME, OLDA, JSON.stringify({ frames: [OLDA, OLD, LOST], fps: 8 }), GAME, OLD, GAME, NEW, GAME, LOST]);
    t.after(() => db.run("DELETE FROM gallery_favorites WHERE file LIKE '@cg/%'"));
    const mine = async () => (await call('GET', `/api/favorites?game=${GAME}`)).data.filter((f) => f.file.startsWith('@cg/'));
    assert.deepStrictEqual((await mine()).map((f) => [f.file, f.frames || null]), [[NEWA, [NEWA, NEW]], [NEW, null]],
        'прежний адрес — новым; сердечко на обоих — одна плитка; цель, которой нет в оглавлении, — не видно');
    assert.deepStrictEqual((await db.all("SELECT file FROM gallery_favorites WHERE file LIKE '@cg/%' ORDER BY at DESC")).map((r) => r.file), [OLDA, OLD, NEW, LOST], 'записи не переписаны');
    assert.strictEqual((await call('DELETE', `/api/favorites?game=${GAME}&f=${encodeURIComponent(NEW)}`)).status, 200);
    assert.deepStrictEqual((await db.all("SELECT file FROM gallery_favorites WHERE file LIKE '@cg/%' ORDER BY at DESC")).map((r) => r.file), [OLDA, LOST], 'снято и с прежнего адреса');
    assert.deepStrictEqual((await mine()).map((f) => f.file), [NEWA]);
});
test('галерея: номер сцены n в запросе — только целое из цифр, остальное — 404', async () => {
    const gallery = require('./src/services/gallery.js');
    const real = gallery.scene;
    const got = [];
    // Сцену не строим: важно, какой номер дошёл до сервиса
    gallery.scene = async (id, key, tr, opts) => { got.push(opts.n); return opts.n >= 0 && opts.n < 2 ? { steps: [] } : null; };
    try {
        const url = (q) => `/api/gallery/${GAME}/scene?key=k${q}`;
        assert.strictEqual((await call('GET', url(''))).status, 200);
        assert.strictEqual((await call('GET', url('&n=1'))).status, 200);
        for (const bad of ['&n=abc', '&n=0.5', '&n=-1', '&n=999', '&n=', '&n[]=1']) assert.strictEqual((await call('GET', url(bad))).status, 404, bad);
        assert.deepStrictEqual(got, [0, 1, -1, -1, -1, 999, -1, -1]);
    } finally { gallery.scene = real; }
});

test('галерея: длинная ветка сцены (part) — только номер из цифр и из этой сборки; путь вместо номера или сборки файла не открывает', async (t) => {
    const gallery = require('./src/services/gallery.js');
    const ID = 'Far_Branch';
    const root = process.env.GAMES_DIR;
    fs.mkdirSync(path.join(root, ID), { recursive: true });
    t.after(() => { fs.rmSync(path.join(root, ID), { recursive: true, force: true }); fs.rmSync(path.join(gallery.mediaDir, ID), { recursive: true, force: true }); });
    const key = 'events/00001/Far';
    const index = { v: 1, builtAt: 1, scripts: 'scripts-7', screen: { w: 816, h: 624 }, counts: {}, albums: [{ key, kind: 'cg', files: ['img/pictures/a.png'], script: true }] };
    t.mock.method(gallery, 'cached', async (id) => (id === ID ? index : null));
    const put = (part, body) => { const f = gallery.scriptPath(ID, 'scripts-7', key, part); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(body)); };
    put(0, { files: ['img/pictures/a.png'], sounds: [], parts: [[]], steps: [{ k: 'pic', i: 0 }, { k: 'say', l: ['Start'] }, { k: 'choice', o: ['a', 'b'], i: 0, c: 'ce1:3', b: [null, 'big'], far: { 1: 1 } }, { k: 'join', c: 'ce1:3' }] });
    put(1, { steps: [{ k: 'say', l: ['Long'] }] });
    // Рядом лежит то, о чём сценарий не знает
    put(2, { steps: [{ k: 'say', l: ['Secret'] }] });
    const url = (q = '') => `/api/gallery/${ID}/scene?key=${encodeURIComponent(key)}${q}`;
    const base = await call('GET', url('&ui=ru'));
    assert.deepStrictEqual([base.status, base.data.parts, base.data.build], [200, [[]], 'scripts-7'], JSON.stringify(base.data));
    const part = await call('GET', url('&ui=ru&part=1&build=scripts-7'));
    assert.deepStrictEqual([part.status, part.data], [200, { steps: [{ k: 'say', who: '', text: 'Long' }] }]);
    for (const bad of ['&part=2&build=scripts-7', '&part=0&build=scripts-7', '&part=1', '&part=1&build=scripts-6', '&part=1&build=../Far_Branch/scripts-7', '&part[]=1&build=scripts-7', '&part=1.0&build=scripts-7', '&part=../x&build=scripts-7', '&part=&build=scripts-7', '&part=1&build[]=scripts-7'])
        assert.strictEqual((await call('GET', url(bad))).status, 404, bad);
    // Чужая игра и чужой альбом — 404, хоть номер и сборка верные
    assert.strictEqual((await call('GET', `/api/gallery/${GAME}/scene?key=${encodeURIComponent(key)}&part=1&build=scripts-7`)).status, 404);
    assert.strictEqual((await call('GET', `/api/gallery/${ID}/scene?key=other&part=1&build=scripts-7`)).status, 404);
});

test('галерея: «Открыть сцену» из «Кто есть кто» — line («m5e1:4») доходит до сервиса сырыми строками реплики (lineKey) с номером окна at; кривой line — как без него', async (t) => {
    const gallery = require('./src/services/gallery.js');
    const people = require('./src/services/people.js');
    const got = [];
    t.mock.method(gallery, 'scene', async (id, key, tr, opts) => { got.push([opts.line, opts.near]); return { steps: [] }; });
    const asked = [];
    t.mock.method(people, 'lineKey', async (id, place, k) => { asked.push([place, k]); return k === 4 ? 'p1 1' : ''; });
    const url = (q) => `/api/gallery/${GAME}/scene?key=k${q}`;
    for (const q of ['&line=m5e1:4&at=2', '&line=ce3:4', '&line=m5e1:9&at=1', '&line=../x:4', '&line=m5e1&at=2', '&at=2', '&line=m5e1:4&at=-1']) assert.strictEqual((await call('GET', url(q))).status, 200, q);
    assert.deepStrictEqual(asked, [['m5e1', 4], ['ce3', 4], ['m5e1', 9], ['m5e1', 4]], 'только место и номер по шаблону');
    assert.deepStrictEqual(got, [['p1 1', 2], ['p1 1', 0], [undefined, undefined], [undefined, undefined], [undefined, undefined], [undefined, undefined], ['p1 1', 0]]);
});
test('разбор картинок: переключатель в настройках главнее PICTURE_PASS и действует сразу; поиск и лента говорят, что он выключен', async (t) => {
    const gallery = require('./src/services/gallery.js');
    const env = process.env.PICTURE_PASS;
    t.after(() => { if (env === undefined) delete process.env.PICTURE_PASS; else process.env.PICTURE_PASS = env; });
    // Сборка галерей всей библиотеки здесь не нужна: смотрим, что её попросили
    const asked = t.mock.method(gallery, 'prepare', () => {});
    const stopped = t.mock.method(gallery, 'stopPictures', () => {});
    const set = (value) => call('POST', '/api/settings/options', { json: { name: 'picture_analysis', value } });
    const on = async () => (await call('GET', '/api/pictures/status?peek=1')).data.analysis.on;
    process.env.PICTURE_PASS = '1';
    assert.strictEqual(await on(), true, 'не трогали — как в окружении');
    assert.strictEqual((await call('GET', '/api/pictures/feed')).data.off, undefined);
    const off = await set(false);
    assert.strictEqual(off.status, 200, 'PICTURE_PASS — значение по умолчанию, а не запрет менять');
    assert.deepStrictEqual([off.data.options.picture_analysis.value, off.data.options.picture_analysis.fromEnv], [false, false]);
    assert.strictEqual((await dbService.get().get("SELECT value FROM settings WHERE key = 'picture_analysis'")).value, 'false');
    assert.strictEqual(await on(), false);
    assert.strictEqual(stopped.mock.callCount(), 1, 'очереди и модели останавливаются сразу');
    assert.strictEqual((await call('GET', '/api/pictures/feed')).data.off, true);
    assert.deepStrictEqual(await call('GET', '/api/pictures/search?q=maid').then((r) => [r.status, r.data]), [503, { error: 'unavailable', off: true }]);
    assert.strictEqual((await call('GET', '/api/pictures/search?q=maid', { auth: false })).status, 401);
    process.env.PICTURE_PASS = '0';
    const before = asked.mock.callCount();
    assert.strictEqual((await set(true)).data.options.picture_analysis.value, true, 'и наоборот: PICTURE_PASS=0, а человек включил');
    assert.strictEqual(await on(), true);
    assert.strictEqual(asked.mock.callCount(), before + 1, 'разбор начинается без перезапуска');
    assert.strictEqual((await set(null)).data.options.picture_analysis.value, false, 'вернули — снова как в окружении');
    assert.strictEqual(await dbService.get().get("SELECT value FROM settings WHERE key = 'picture_analysis'"), undefined);
});
test('скорость разбора картинок: чужое значение — 400; сохранённое действует сразу и закрывает сессию разметчика', async (t) => {
    const gallery = require('./src/services/gallery.js');
    const closed = t.mock.method(gallery.tags.hold, 'unload', () => {});
    const set = (value) => call('POST', '/api/settings/options', { json: { name: 'picture_speed', value } });
    for (const bad of ['turbo', 5, true]) assert.strictEqual((await set(bad)).status, 400, String(bad));
    assert.strictEqual(closed.mock.callCount(), 0);
    assert.strictEqual(await dbService.get().get("SELECT value FROM settings WHERE key = 'picture_speed'"), undefined);
    const fast = await set('fast');
    assert.deepStrictEqual([fast.status, fast.data.options.picture_speed.value, fast.data.options.picture_speed.fromEnv], [200, 'fast', false]);
    assert.strictEqual(closed.mock.callCount(), 1);
    assert.strictEqual((await dbService.get().get("SELECT value FROM settings WHERE key = 'picture_speed'")).value, 'fast');
    assert.strictEqual((await set(null)).data.options.picture_speed.value, 'quiet');
    assert.strictEqual(closed.mock.callCount(), 2);
});
test('поиск по картинкам: слова → кадры игр библиотеки по близости векторов, чужое и пропавшее не показываем', async () => {
    const gallery = require('./src/services/gallery.js');
    const text = require('./src/services/galleryText.js');
    await gallery.forget(GAME);
    await gallery.build(GAME).promise;
    // Векторы кадров — как их кладёт visionPass: по байту на число, масштаб 200 (число 0,6 — байт 120)
    const pack = (head) => Buffer.from(Int8Array.from({ length: 512 }, (_, i) => head[i] || 0)).toString('base64');
    const save = (id, embeds) => {
        fs.mkdirSync(path.join(gallery.mediaDir, id), { recursive: true });
        fs.writeFileSync(gallery.visionPath(id), JSON.stringify({ version: gallery.vision.version, scores: {}, embeds }));
    };
    save(GAME, {
        'img/pictures/cg.png\n67': pack([120]),                       // совпадает с запросом
        'movies/opening.webm\n20': pack([36, 114]),                   // далеко
        'img/pictures/gone.png\n1': pack([120]),                      // в оглавлении нет — пересобрали после ответа
    });
    save('Not_In_Library', { 'img/pictures/cg.png\n67': pack([120]) });
    const realEmbed = text.embed;
    try {
        text.prepare = () => ({ state: 'ready' });
        // «a picture» — нейтральный запрос поиска: у настоящего слова лучший кадр выделяется сильнее, чем у него (его вектор ни на что не похож); у «zzqxw» — тот же вектор, выделяться нечему
        const at = (k) => Float32Array.from({ length: 512 }, (_, i) => (i === k ? 1 : 0));
        text.embed = async (q) => (q === 'unavailable' ? null : q === 'a picture' || q === 'zzqxw' ? at(5) : at(0));
        const search = (q, extra = '') => call('GET', `/api/pictures/search?q=${encodeURIComponent(q)}${extra}`);
        const found = await search('горничная');
        assert.strictEqual(found.status, 200);
        assert.strictEqual(found.data.games, 1, 'игра не из библиотеки в поиске не участвует');
        assert.deepStrictEqual(found.data.results.map((r) => [r.game, r.file]), [[GAME, 'img/pictures/cg.png'], [GAME, 'movies/opening.webm']], 'по близости; кадра вне оглавления нет');
        assert.ok(found.data.results[0].score === 0.6 && found.data.results[1].score === 0.18);
        assert.strictEqual((await search('maid', '&limit=1')).data.results.length, 1);
        // Бессмыслица не находит «самые близкие» кадры: пусто, а игры считаются — окно скажет «Ничего не нашлось»
        const gibberish = await search('zzqxw');
        assert.deepStrictEqual([gibberish.status, gibberish.data.results, gibberish.data.games, gibberish.data.more], [200, [], 1, false]);
        // Как поиск понял запрос: английскими словами; слово, которого словарь не знает, — отдельно
        assert.strictEqual(found.data.understood, 'maid');
        assert.strictEqual(found.data.more, false);
        assert.ok(!('understood' in (await search('maid')).data), 'английский запрос — без «Искал»');
        assert.deepStrictEqual((await search('горничная кракозябра')).data.unknown, ['кракозябра']);
        // «Ещё»: вторая страница — со второй картинки
        assert.deepStrictEqual((await search('maid', '&limit=1&from=1')).data.results.map((r) => r.file), ['movies/opening.webm']);
        // «Похожие»: по вектору кадра, сам кадр не в счёт; чужая игра или кадр вне оглавления — 400 и 404
        const like = (q) => call('GET', `/api/pictures/similar?${q}`);
        const similar = await like(`game=${encodeURIComponent(GAME)}&f=${encodeURIComponent('img/pictures/cg.png')}`);
        assert.strictEqual(similar.status, 200);
        assert.deepStrictEqual(similar.data.results.map((r) => r.file), ['movies/opening.webm']);
        assert.strictEqual((await like(`game=${encodeURIComponent(GAME)}&f=${encodeURIComponent('img/pictures/gone.png')}`)).status, 404);
        assert.strictEqual((await like('game=..&f=x.png')).status, 400);
        assert.strictEqual((await like(`game=${encodeURIComponent(GAME)}`)).status, 400);
        assert.strictEqual((await call('GET', `/api/pictures/similar?game=${encodeURIComponent(GAME)}&f=x.png`, { auth: false })).status, 401);
        // Теги картинок: разметчика нет (тесты) — пусто, а не ошибка; кривой запрос — 400
        assert.deepStrictEqual((await call('GET', `/api/gallery/${encodeURIComponent(GAME)}/tags`)).data, { files: [], tags: [], hidden: [] });
        assert.deepStrictEqual((await call('GET', `/api/gallery/${encodeURIComponent(GAME)}/tags?f=img/pictures/cg.png`)).data, { tags: [] });
        assert.strictEqual((await call('GET', `/api/gallery/${encodeURIComponent(GAME)}/tags?f=${'x'.repeat(1001)}`)).status, 400);
        // Скрытые теги: добавить, повтор не удваивает, убрать; без входа — нельзя; мусор не попадает
        const hide = (body) => call('POST', '/api/pictures/hidden', { json: body });
        assert.deepStrictEqual((await hide({ add: ['maid', 'maid', 7, ''] })).data, { tags: ['maid'] });
        assert.deepStrictEqual((await call('GET', '/api/pictures/hidden')).data, { tags: ['maid'] });
        assert.strictEqual((await call('POST', '/api/pictures/hidden', { json: { add: ['x'] }, auth: false })).status, 401);
        assert.deepStrictEqual((await hide({ add: ['toddler', 'child_art', '1girl'] })).data, { tags: ['maid'] }, 'служебные и про детей не записываем');
        // Тег из списка владельца человек добавить может: его список пишется в базу, и по чужому списку записи пропали бы насовсем
        await call('POST', '/api/settings/blocked', { json: { key: 'glasses' } });
        try {
            assert.deepStrictEqual((await hide({ add: ['glasses'] })).data, { tags: ['maid', 'glasses'] }, 'тег из списка владельца записывается');
            await hide({ remove: ['glasses'] });
        } finally { await call('POST', '/api/settings/blocked', { json: { key: '' } }); }
        assert.deepStrictEqual((await hide({ remove: ['maid'] })).data, { tags: [] });
        // Теги кадров по играм и «Что на картинках»: разметчика нет — пусто, а не ошибка
        assert.deepStrictEqual((await call('GET', '/api/pictures/games')).data, { covered: 0, tags: [], games: {} });
        assert.strictEqual((await call('GET', '/api/pictures/games', { auth: false })).status, 401);
        assert.deepStrictEqual((await call('GET', `/api/gallery/${encodeURIComponent(GAME)}/inside`)).data, { frames: 0, tags: [] });
        assert.strictEqual((await call('GET', `/api/gallery/${encodeURIComponent(GAME)}/inside`, { auth: false })).status, 401);
        // Заметка и подборки: хранятся у игры, неверное не принимается; переименование и удаление подборки игры не трогают
        const meta = (json) => call('POST', `/api/games/${encodeURIComponent(GAME)}/meta`, { json });
        const mine = async () => (await call('GET', '/api/games')).data.find((g) => g.id === GAME);
        assert.deepStrictEqual([(await mine()).notes, (await mine()).lists], ['', []]);
        assert.strictEqual((await meta({ notes: 'застрял на боссе' })).status, 200);
        assert.strictEqual((await meta({ lists: ['  На   вечер ', 'На вечер', 'Ждать перевод'] })).status, 200);
        assert.strictEqual((await mine()).notes, 'застрял на боссе');
        assert.deepStrictEqual((await mine()).lists, ['На вечер', 'Ждать перевод'], 'лишние пробелы и повторы убраны');
        for (const bad of [{ notes: 'x'.repeat(5001) }, { notes: 5 }, { lists: 'строка' }, { lists: [''] }, { lists: ['x'.repeat(61)] }, { lists: [7] }]) {
            assert.strictEqual((await meta(bad)).status, 400, JSON.stringify(bad).slice(0, 40));
        }
        assert.strictEqual((await mine()).notes, 'застрял на боссе', 'после отказа всё как было');
        // Границы: что влезает — принимается. Поломанный столбец не роняет список игр
        assert.strictEqual((await meta({ lists: ['x'.repeat(60)] })).status, 200);
        assert.strictEqual((await meta({ lists: Array.from({ length: 51 }, (_, i) => `n${i}`) })).status, 400);
        assert.strictEqual((await meta({ lists: Array.from({ length: 50 }, (_, i) => `n${i}`) })).status, 200);
        assert.strictEqual((await meta({ lists: ['На вечер', 'Ждать перевод'] })).status, 200);
        const change = (json, opts = {}) => call('POST', '/api/games/lists/change', { json, ...opts });
        assert.deepStrictEqual((await change({ from: 'На вечер', to: 'Вечером' })).data, { changed: 1 });
        assert.deepStrictEqual((await mine()).lists, ['Вечером', 'Ждать перевод']);
        assert.deepStrictEqual((await change({ from: 'Вечером', to: 'Ждать перевод' })).data, { changed: 1 });
        assert.deepStrictEqual((await mine()).lists, ['Ждать перевод'], 'в уже существующую — слияние, без повтора');
        assert.deepStrictEqual((await change({ from: 'Такой нет', to: 'Другая' })).data, { changed: 0 });
        assert.strictEqual((await change({ from: '' })).status, 400);
        assert.strictEqual((await change({ from: 'Ждать перевод', to: '' })).status, 400, 'пустое новое имя — не удаление');
        assert.deepStrictEqual((await change({ from: 'Ждать перевод' })).data, { changed: 1 });
        assert.deepStrictEqual((await mine()).lists, []);
        assert.strictEqual((await mine()).notes, 'застрял на боссе', 'игра и заметка на месте');
        assert.strictEqual((await change({ from: 'x' }, { auth: false })).status, 401);
        assert.strictEqual((await meta({ notes: '' })).status, 200);
        // Лента картинок: разметчика нет — пусто, а не ошибка; разбор в тестах выключен — так и сказано
        assert.deepStrictEqual((await call('GET', '/api/pictures/feed')).data, { games: [], off: true });
        assert.strictEqual((await call('GET', '/api/pictures/feed', { auth: false })).status, 401);
        // Панель «Теги» окна «Галерея»: разметки нет — пусто; теги про детей в адресе не ищутся, мусор в tag не роняет
        assert.deepStrictEqual((await call('GET', '/api/pictures/tags?tag=maid&tag=toddler&no[]=x&no=')).data, { total: 0, tags: [], hidden: [] });
        assert.deepStrictEqual((await call('GET', '/api/pictures/feed?tag=maid&no=swimsuit')).data, { games: [], off: true });
        assert.strictEqual((await call('GET', '/api/pictures/tags', { auth: false })).status, 401);
        // Своя картинка: только картинка и только со входом; модели нет — честный ответ. Кривой вектор — 400
        const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(20)]);
        const send = (raw, opts = {}) => call('POST', '/api/pictures/by-image', { raw, ...opts });
        assert.strictEqual((await send(Buffer.from('#EXTM3U\nfile:///etc/passwd'))).status, 400, 'плейлист до ffmpeg не доходит');
        assert.strictEqual((await send(Buffer.alloc(0))).status, 400);
        assert.strictEqual((await send(png, { auth: false })).status, 401);
        assert.strictEqual((await send(png)).status, 503);
        assert.strictEqual((await send(Buffer.concat([png, Buffer.alloc(26 * 1024 * 1024)]))).status, 413);
        assert.strictEqual((await call('GET', '/api/pictures/similar?v=AAAA')).status, 400);
        assert.deepStrictEqual((await call('GET', `/api/pictures/similar?v=${encodeURIComponent(Buffer.alloc(512).toString('base64'))}`)).status, 200);
        // Про детей не ищем — пусто, как «ничего не нашлось», на любом языке
        for (const q of ['child', 'малыш', 'ребёнок']) assert.deepStrictEqual((await search(q)).data.results, [], q);
        assert.strictEqual((await call('GET', '/api/gallery/../tags')).status === 200, false);
        assert.strictEqual((await call('GET', `/api/gallery/${encodeURIComponent(GAME)}/tags`, { auth: false })).status, 401);
        for (const bad of ['', '   ', 'x'.repeat(101)]) assert.strictEqual((await search(bad)).status, 400, 'пустой или слишком длинный запрос');
        assert.strictEqual((await call('GET', '/api/pictures/search')).status, 400);
        assert.strictEqual((await search('unavailable')).status, 503, 'модели текста нет — честный ответ, а не пустой список');
        assert.strictEqual((await call('GET', '/api/pictures/search?q=maid', { auth: false })).status, 401);
        // Модель слов ещё качается — ответ сразу, со сколько скачано; выключена или не вышла — unavailable. Окно открылось — status
        text.prepare = () => ({ state: 'preparing', done: 5, total: 270 });
        assert.deepStrictEqual(await search('maid').then((r) => [r.status, r.data]), [503, { error: 'preparing', done: 5, total: 270 }]);
        assert.deepStrictEqual((await call('GET', '/api/pictures/status')).data, { state: 'preparing', done: 5, total: 270, analysis: { on: false, state: 'unavailable' } });
        text.prepare = () => ({ state: 'off' });
        assert.deepStrictEqual(await search('maid').then((r) => [r.status, r.data]), [503, { error: 'unavailable', off: true }]);
        assert.strictEqual((await call('GET', '/api/pictures/status', { auth: false })).status, 401);
        // Есть ли разобранные игры — только по просьбе (опросы хода разбора идут часто) и только да или нет
        assert.strictEqual((await call('GET', '/api/pictures/status?peek=1')).data.tagged, undefined);
        assert.strictEqual(typeof (await call('GET', '/api/pictures/status?peek=1&tagged=1')).data.tagged, 'boolean');
        // Пункт «Избранное» в меню: тоже только да или нет
        assert.strictEqual(typeof (await call('GET', '/api/pictures/status?peek=1&tagged=1')).data.faved, 'boolean');
        text.prepare = () => ({ state: 'ready' });
        // Сбой — общий код, а не текст ошибки (в нём бывают пути на диске)
        text.embed = async () => { throw new Error('/srv/секретный/путь'); };
        const broken = await search('maid');
        assert.deepStrictEqual([broken.status, broken.data], [500, { error: 'search-failed' }]);
    } finally {
        text.embed = realEmbed;
        delete text.prepare;
        fs.rmSync(path.join(gallery.mediaDir, 'Not_In_Library'), { recursive: true, force: true });
        fs.rmSync(gallery.visionPath(GAME), { force: true });
    }
});
test('поиск по репликам: вход, проверка запроса и игры, форма ответа, сбой без путей, индекс недоступен — 503', async () => {
    const lines = require('./src/services/sceneLines.js');
    const search = (q, extra = '') => call('GET', `/api/lines/search?q=${encodeURIComponent(q)}${extra}`);
    assert.strictEqual((await call('GET', '/api/lines/search?q=husband', { auth: false })).status, 401);
    for (const bad of ['', '   ', 'x'.repeat(101)]) assert.strictEqual((await search(bad)).status, 400, 'пустой или слишком длинный запрос');
    assert.strictEqual((await call('GET', '/api/lines/search')).status, 400);
    assert.deepStrictEqual((await search('он')).data, { error: 'short' }, 'короткий запрос нашёл бы полбиблиотеки');
    for (const bad of ['&game=..', '&game=a%2Fb', '&game[]=x']) assert.deepStrictEqual((await search('husband', bad)).data, { error: 'bad-game' }, bad);
    // Настоящий индекс (пустой): форма ответа, игры библиотеки посчитаны
    const empty = await search('husband');
    assert.strictEqual(empty.status, 200);
    assert.ok(empty.data.total === 0 && Array.isArray(empty.data.games) && Array.isArray(empty.data.scenes) && empty.data.library >= 1, JSON.stringify(empty.data));
    let seen = null;
    try {
        lines.search = async (q, opts) => { seen = { q, ...opts }; return { total: 0, games: [], indexed: 0, library: opts.ids.length, building: null, scenes: [] }; };
        await search('  husband  ', `&game=${GAME}&limit=999`);
        assert.deepStrictEqual([seen.q, seen.game, seen.limit, seen.ids.includes(GAME)], ['husband', GAME, 60, true]);
        await search('husband', '&limit=abc');
        assert.strictEqual(seen.limit, 24, 'по умолчанию — 24 сцены');
        lines.search = async () => null;
        assert.deepStrictEqual(await search('husband').then((r) => [r.status, r.data]), [503, { error: 'unavailable' }]);
        // Сбой — общий код, а не текст ошибки (в нём бывают пути на диске)
        lines.search = async () => { throw new Error('/srv/секретный/путь'); };
        const err = console.error;
        console.error = () => {};
        try { assert.deepStrictEqual(await search('husband').then((r) => [r.status, r.data]), [500, { error: 'search-failed' }]); } finally { console.error = err; }
    } finally {
        // Своё свойство поверх метода класса — убрать, метод снова из класса
        delete lines.search;
    }
});
test('галерея: звуки — разделы по папкам, расшифрованный звук с Range, чужие пути — 404', async () => {
    const ID = 'Sound_Game';
    const www = path.join(root, ID, 'www');
    const key = '00112233445566778899aabbccddeeff';
    const put = (rel, data) => { fs.mkdirSync(path.dirname(path.join(www, rel)), { recursive: true }); fs.writeFileSync(path.join(www, rel), data); };
    // Как кладёт RPG Maker: 16 байт своего заголовка, потом звук с первыми 16 байтами, сложенными по XOR с ключом
    const seal = (data) => {
        const body = Buffer.from(data);
        for (let i = 0; i < 16; i++) body[i] ^= parseInt(key.substr((i % 16) * 2, 2), 16);
        return Buffer.concat([Buffer.from('RPGMV\0\0\0\0\x03\x01\0\0\0\0\0', 'latin1'), body]);
    };
    const ogg = (tag) => Buffer.concat([Buffer.from('OggS\0\x02'), Buffer.from(tag.padEnd(34, '.'))]);
    fs.mkdirSync(path.join(www, 'img'), { recursive: true });
    put('data/System.json', JSON.stringify({ encryptionKey: key }));
    put('audio/bgm/Theme1.rpgmvo', seal(ogg('theme')));
    put('audio/bgm/Theme2.ogg_', seal(ogg('theme2')));
    put('audio/bgm/Plain.ogg', ogg('plain'));
    put('audio/me/Fanfare.m4a_', seal(Buffer.from('....ftypM4A ' + 'x'.repeat(30))));
    put('audio/bgs/Rain.ogg', ogg('rain'));
    put('audio/se/Click.ogg', ogg('click'));
    put('audio/se/voice_hey1.ogg', ogg('hey'));
    put('audio/voice/elena_01_jp.rpgmvo', seal(ogg('v1')));
    put('audio/voice/elena_02_jp.rpgmvo', seal(ogg('v2')));
    put('audio/notes.txt', 'не звук');

    const got = await call('GET', `/api/gallery/${ID}/sounds`);
    const list = got.data;
    assert.strictEqual(got.status, 200, JSON.stringify(got.data));
    assert.strictEqual(list.count, 9);
    assert.deepStrictEqual(list.albums.map((a) => [a.section, a.key, a.files.length]), [
        ['music', 'audio/bgm', 3], ['music', 'audio/me', 1], ['voice', 'audio/se#voice', 1], ['voice', 'audio/voice', 2],
        ['ambience', 'audio/bgs', 1], ['effects', 'audio/se', 1]]);
    assert.strictEqual((await call('GET', '/api/gallery/Nope_Game/sounds')).status, 404);

    const url = (f) => `/api/gallery/${ID}/audio?f=${encodeURIComponent(f)}`;
    const sealed = await call('GET', url('audio/bgm/Theme1.rpgmvo'));
    assert.deepStrictEqual([sealed.status, sealed.headers['content-type']], [200, 'audio/ogg']);
    assert.deepStrictEqual(sealed.raw, ogg('theme'), 'расшифрован: те же байты, что до шифрования');
    assert.deepStrictEqual((await call('GET', url('audio/bgm/Theme2.ogg_'))).raw, ogg('theme2'), 'MZ — .ogg_');
    assert.strictEqual((await call('GET', url('audio/me/Fanfare.m4a_'))).headers['content-type'], 'audio/mp4');
    const plain = await call('GET', url('audio/bgm/Plain.ogg'));
    assert.deepStrictEqual([plain.status, plain.headers['content-type'], plain.raw], [200, 'audio/ogg', ogg('plain')]);

    const part = await call('GET', url('audio/bgm/Theme1.rpgmvo'), { headers: { range: 'bytes=4-9' } });
    assert.deepStrictEqual([part.status, part.headers['content-range'], part.raw], [206, `bytes 4-9/${ogg('theme').length}`, ogg('theme').subarray(4, 10)]);
    const tail = await call('GET', url('audio/bgm/Theme1.rpgmvo'), { headers: { range: 'bytes=-4' } });
    assert.deepStrictEqual([tail.status, tail.raw], [206, ogg('theme').subarray(-4)]);
    assert.strictEqual((await call('GET', url('audio/bgm/Theme1.rpgmvo'), { headers: { range: 'bytes=999-' } })).status, 416);
    // Диапазон через границу 16 байт с XOR: расшифрована только первая часть, остальное — как в файле
    const across = await call('GET', url('audio/bgm/Theme1.rpgmvo'), { headers: { range: 'bytes=10-30' } });
    assert.deepStrictEqual([across.status, across.headers['content-range'], across.raw], [206, `bytes 10-30/${ogg('theme').length}`, ogg('theme').subarray(10, 31)]);
    const after = await call('GET', url('audio/bgm/Theme1.rpgmvo'), { headers: { range: 'bytes=20-' } });
    assert.deepStrictEqual([after.status, after.raw], [206, ogg('theme').subarray(20)]);
    const plainPart = await call('GET', url('audio/bgm/Plain.ogg'), { headers: { range: 'bytes=0-3' } });
    assert.deepStrictEqual([plainPart.status, plainPart.raw.toString()], [206, 'OggS'], 'обычный файл — Range через sendFile');

    for (const bad of ['../www/data/System.json', 'data/System.json', 'audio/notes.txt', 'audio/bgm/none.ogg', 'audio/bgm/../../data/System.json']) {
        assert.strictEqual((await call('GET', url(bad))).status, 404, bad);
    }
    assert.strictEqual((await call('GET', url('audio/bgm/Plain.ogg'), { auth: false })).status, 401, 'без входа — нет');
});
test('галерея: звуки — папка Audio с большой буквы находится, вложенная — нет', async () => {
    const ID = 'Sound_Case';
    const www = path.join(root, ID, 'www');
    const put = (rel) => { fs.mkdirSync(path.dirname(path.join(www, rel)), { recursive: true }); fs.writeFileSync(path.join(www, rel), 'OggS....'); };
    fs.mkdirSync(path.join(www, 'img'), { recursive: true });
    put('data/System.json');
    put('Audio/BGM/Theme.ogg');
    put('Audio/voice/hey.ogg');
    put('www/Audio/BGM/Nested.ogg');
    const resp = await call('GET', `/api/gallery/${ID}/sounds`);
    const list = resp.data;
    assert.strictEqual(resp.status, 200, JSON.stringify(resp.data));
    assert.deepStrictEqual(list.albums.map((a) => [a.section, a.name, a.files]), [['music', 'BGM', ['Audio/BGM/Theme.ogg']], ['voice', 'voice', ['Audio/voice/hey.ogg']]]);
    const got = await call('GET', `/api/gallery/${ID}/audio?f=${encodeURIComponent('Audio/BGM/Theme.ogg')}`);
    assert.deepStrictEqual([got.status, got.raw.toString()], [200, 'OggS....']);
});
test('галерея: сцена для плеера — шаги и файлы альбома; чужой ключ, альбом без сценария, неизвестная игра — 404; без входа — нет', async () => {
    const ID = 'Scene_Game';
    const www = path.join(root, ID, 'www');
    fs.mkdirSync(path.join(www, 'img', 'pictures'), { recursive: true });
    fs.mkdirSync(path.join(www, 'data'), { recursive: true });
    fs.writeFileSync(path.join(www, 'img', 'pictures', 'cg.png'), PNG);
    const gallery = require('./src/services/gallery.js');
    await gallery.forget(ID);
    await gallery.build(ID).promise;
    // Альбом со сценарием, как его оставляет сборка: флаг в оглавлении и файл в папке сценариев этой сборки
    const key = 'events/00001/Сцена';
    const file = gallery.indexPath(ID);
    const index = JSON.parse(fs.readFileSync(file, 'utf8'));
    index.albums.push({ key, kind: 'cg', w: 1, h: 1, files: ['img/pictures/cg.png'], script: true });
    index.scripts = 'scripts-1';
    fs.writeFileSync(file, JSON.stringify(index));
    gallery.memo.delete(ID);
    fs.mkdirSync(path.dirname(gallery.scriptPath(ID, index.scripts, key)), { recursive: true });
    fs.writeFileSync(gallery.scriptPath(ID, index.scripts, key), JSON.stringify({ sounds: ['audio/bgm/Theme.ogg'], steps: [
        { k: 'snd', kind: 'bgm', f: 0, vol: 80, pitch: 100, pan: 0 }, { k: 'pic', i: 0 },
        { k: 'say', l: ['\\C[2]【Анна】\\C[0]', 'Привет, \\V[3]!'], v: { 3: 5 } }, { k: 'wait', n: 30 },
        { k: 'choice', o: ['Да', 'Нет'], i: 0 }] }));

    const url = (k, id = ID) => `/api/gallery/${id}/scene?key=${encodeURIComponent(k)}`;
    const got = await call('GET', url(key));
    assert.strictEqual(got.status, 200, JSON.stringify(got.data));
    assert.deepStrictEqual(got.data, { files: ['img/pictures/cg.png'], steps: [
        { k: 'snd', kind: 'bgm', f: 'audio/bgm/Theme.ogg', vol: 80, pitch: 100, pan: 0 }, { k: 'pic', i: 0 },
        { k: 'say', who: 'Анна', text: 'Привет, 5!' }, { k: 'wait', n: 30 }, { k: 'choice', o: ['Да', 'Нет'], i: 0 }], screen: index.screen });
    // Язык реплик в запросе: у игры без таблиц любые значения (и странные: массив, объект, «../», нулевой байт) отдают то же тело
    for (const extra of ['&lang=en&ui=ru', '&lang=en&lang=ja', '&lang[x]=1', '&lang=../../x,ZZZZZZZZZ&ui=%00']) {
        const same = await call('GET', url(key) + extra);
        assert.strictEqual(same.status, 200, extra);
        assert.deepStrictEqual(same.data, got.data, extra);
    }
    // Остальные случаи (нет ключа, альбом без сценария, чужой ключ) — в tests/server.scenes.test.js, у сервиса: здесь каждый запрос
    // считает ограничитель API, а до него остаётся мало
    assert.strictEqual((await call('GET', url('events/00009/нет'))).status, 404, 'такого альбома нет');
    assert.strictEqual((await call('GET', url(key, 'Nope_Game'))).status, 404, 'игры нет');
    assert.strictEqual((await call('GET', url(key), { auth: false })).status, 401, 'без входа — нет');
    // Кто в сценах: одна сцена, одна реплика Анны — ряда нет, подпись плитки есть; чужая игра — 404; без сценариев — {}
    const cast = await call('GET', `/api/gallery/${ID}/cast`);
    // Немая по ряду сцена (одна реплика Анны) — в quiet: запасной состав «Кто есть кто» (sceneCast.tabCast)
    const quiet = { [`${key}\n0`]: { say: [['Анна', 1]], said: [], like: [], files: ['cg'] } };
    assert.deepStrictEqual([cast.status, cast.data], [200, { scenes: { names: [], rows: {}, w: { [`${key}\n0`]: ['Анна'] }, lead: [], leadRows: {}, quiet }, dialogue: { names: [], rows: {}, w: {}, lead: [], leadRows: {}, quiet: {} } }]);
    assert.strictEqual((await call('GET', '/api/gallery/Nope_Game/cast')).status, 404);
    assert.deepStrictEqual((await call('GET', '/api/gallery/Sound_Case/cast')).data, {});
    // С языком — те же ряды; имён «Кто есть кто» (shown) нет: прохода по этой игре нет, ряд его не ждёт
    assert.deepStrictEqual((await call('GET', `/api/gallery/${ID}/cast?lang=ru`)).data, cast.data);
});
test('галерея: ряд «Кто в сцене» с lang — shown и who из готового прохода; проход не успел за CAST_NAMES_MS — ответ без них, ряд не ждёт', async (t) => {
    const gallery = require('./src/services/gallery.js');
    const people = require('./src/services/people.js');
    const table = { scenes: { names: [['リゼ', 2], ['Lise', 1]], rows: { a: [0], b: [1] }, w: {}, lead: [], leadRows: {} }, dialogue: { names: [], rows: {}, w: {}, lead: [], leadRows: {} } };
    t.mock.method(gallery, 'cast', async () => table);
    const asked = [];
    const shown = t.mock.method(people, 'castShown', async (id, lang, labels, who) => { asked.push([lang, labels]); who['リゼ'] = 'a1'; who.Lise = 'a1'; return { リゼ: 'Лиза', Lise: 'Лиза' }; });
    const ready = await call('GET', `/api/gallery/${GAME}/cast?lang=ru`);
    assert.strictEqual(ready.status, 200, JSON.stringify(ready.data));
    assert.deepStrictEqual([ready.data.shown, ready.data.who], [{ リゼ: 'Лиза', Lise: 'Лиза' }, { リゼ: 'a1', Lise: 'a1' }]);
    assert.deepStrictEqual(asked, [['ru', ['リゼ', 'Lise']]]);
    // Имена не переводятся (shown пуст), а подпись → человек есть: who приходит один — по нему «Её сцены» выбирают человека
    shown.mock.mockImplementationOnce(async (id, lang, labels, who) => { who.Lise = 'a1'; return {}; });
    const bare = await call('GET', `/api/gallery/${GAME}/cast?lang=ru`);
    assert.deepStrictEqual([bare.data.shown, bare.data.who], [undefined, { Lise: 'a1' }]);
    // Язык не из списка — имён не спрашиваем
    const plain = await call('GET', `/api/gallery/${GAME}/cast?lang=xx`);
    assert.deepStrictEqual([plain.data.shown, plain.data.who, asked.length], [undefined, undefined, 1]);
    // Проход идёт долго: ответ приходит с рядом без имён (ждём не дольше CAST_NAMES_MS — 1,5 с)
    shown.mock.mockImplementation(() => new Promise(() => {}));
    const t0 = Date.now();
    const slow = await call('GET', `/api/gallery/${GAME}/cast?lang=ru`);
    assert.strictEqual(slow.status, 200);
    assert.deepStrictEqual([slow.data.shown, slow.data.who, slow.data.scenes.names.length], [undefined, undefined, 2]);
    assert.ok(Date.now() - t0 < 5000, 'ряд не завис');
});
// Тест берёт savesSetup (двое людей и сервер игр) — он лежит ниже, но функции подняты, а вызов идёт уже во время прогона
test('сценарий „без спойлеров у выбора“: lk только у невыбранных вариантов своего «Пути»; игра не начата, вопрос не найден — замков нет; чужой «Путь» не считается', async (t) => {
    const { veraId, as } = await savesSetup(t);
    const personStores = require('./src/utils/personStores.js');
    const ID = 'Spoil_Choice';
    const www = path.join(root, ID, 'www');
    fs.mkdirSync(path.join(www, 'img', 'pictures'), { recursive: true });
    fs.mkdirSync(path.join(www, 'data'), { recursive: true });
    fs.writeFileSync(path.join(www, 'img', 'pictures', 'cg.png'), PNG);
    const gallery = require('./src/services/gallery.js');
    await gallery.forget(ID);
    await gallery.build(ID).promise;
    const key = 'events/00001/Сцена';
    const file = gallery.indexPath(ID);
    const index = JSON.parse(fs.readFileSync(file, 'utf8'));
    index.albums.push({ key, kind: 'cg', w: 1, h: 1, files: ['img/pictures/cg.png'], script: true });
    index.scripts = 'scripts-1';
    fs.writeFileSync(file, JSON.stringify(index));
    gallery.memo.delete(ID);
    const say = (text) => ({ k: 'say', l: [text] });
    // Выбор в выборе (ветка «Нет» ведёт к своему вопросу), тот же вопрос второй раз (#1) с иным числом вариантов в «Пути»,
    // вопрос, которого «Путь» не знает
    const inner = { k: 'choice', o: ['x', 'y'], i: 0, c: 'm1e2p0:9', b: [null, [say('Y1')]] };
    const steps = [{ k: 'pic', i: 0 }, say('Q'),
        { k: 'choice', o: ['Да', 'Нет', 'Может'], i: 0, c: 'm1e2p0:5', b: [null, [say('N1'), inner, say('N2'), { k: 'join', c: 'm1e2p0:9' }], []] },
        say('A1'), { k: 'join', c: 'm1e2p0:5' },
        { k: 'choice', o: ['Да', 'Нет', 'Может'], i: 0, c: 'm1e2p0:20#1', b: [null, [say('B1')], []] }, say('B2'), { k: 'join', c: 'm1e2p0:20#1' },
        { k: 'choice', o: ['Да', 'Нет'], i: 0, c: 'm1e2p0:30', b: [null, [say('C1')]] }, say('C2'), { k: 'join', c: 'm1e2p0:30' }];
    fs.mkdirSync(path.dirname(gallery.scriptPath(ID, index.scripts, key)), { recursive: true });
    fs.writeFileSync(gallery.scriptPath(ID, index.scripts, key), JSON.stringify({ steps }));
    const savesRoot = path.join(root, '_saves');
    t.after(() => {
        for (const base of ['', '.journal']) fs.rmSync(path.join(savesRoot, base, ID), { recursive: true, force: true });
        fs.rmSync(path.join(savesRoot, '.people', veraId, '.journal', ID), { recursive: true, force: true });
        fs.rmSync(path.join(root, ID), { recursive: true, force: true });
    });
    // Что человек видел и выбрал: вопрос показан, потом ответ — как делает игра (rpg-fixes: ключ «место:номер команды»)
    const played = async (store, qkey, options, answer, i) => {
        await store.askChoice(ID, { key: qkey, label: 'Вопрос', options });
        await store.add(ID, { kind: 'choice', label: 'Вопрос', key: qkey, answer, i });
    };
    const lks = (steps2) => steps2.filter((x) => x.k === 'choice').map((x) => x.lk);
    const url = (q = '') => `/api/gallery/${ID}/scene?key=${encodeURIComponent(key)}${q}`;
    const owner = personStores.owner.journal;

    // Игру в Mimikin не начинали (записей нет): с nospoil=1 замков нет, ответ как без него
    const plain = await call('GET', url());
    assert.strictEqual(plain.status, 200, JSON.stringify(plain.data));
    const cold = await call('GET', url('&nospoil=1'));
    assert.deepStrictEqual(cold.data, plain.data);
    assert.ok(!JSON.stringify(cold.data).includes('"lk"'));

    await played(owner, 'm1e2p0:5', ['Да', 'Нет', 'Может'], 'Да', 0);
    await played(owner, 'm1e2p0:9', ['x', 'y'], 'y', 1);
    // Число вариантов в «Пути» другое (два, порядок иной): сверка по тексту, «Может» там нет — не выбирали
    await played(owner, 'm1e2p0:20', ['Нет', 'Да'], 'Да', 1);
    const mine = await call('GET', url('&nospoil=1'));
    assert.strictEqual(mine.status, 200);
    const top = mine.data.steps.filter((x) => x.k === 'choice');
    assert.deepStrictEqual(top.map((x) => x.lk), [[1, 2], [1, 2], undefined], 'невыбранные закрыты; вопрос, которого «Путь» не знает, — нет');
    assert.deepStrictEqual(lks(mine.data.steps[2].b[1]), [[0]], 'выбор внутри ветки тоже получает lk');
    // Без nospoil и со странным значением — замков нет
    for (const q of ['', '&nospoil=0', '&nospoil=true', '&nospoil[]=1']) assert.ok(!JSON.stringify((await call('GET', url(q))).data).includes('"lk"'), q || 'без параметра');

    // У Веры свой «Путь»: её ответ другой — и замки другие; у Бориса записей нет — замков нет; владелец от них не меняется
    await played(personStores.storesFor({ id: veraId }).journal, 'm1e2p0:5', ['Да', 'Нет', 'Может'], 'Нет', 1);
    const vera = await call('GET', url('&nospoil=1'), as.vera);
    assert.deepStrictEqual(lks(vera.data.steps), [[0, 2], undefined, undefined]);
    const boris = await call('GET', url('&nospoil=1'), as.boris);
    assert.ok(!JSON.stringify(boris.data).includes('"lk"'));
    assert.deepStrictEqual(lks((await call('GET', url('&nospoil=1'))).data.steps), [[1, 2], [1, 2], undefined]);
});
test('сейвы в окне игры: у слота снимок экрана, где был; без входа — нет', async () => {
    const store = require('./src/routes/saves.js').store;
    await store.write(GAME, 'RPG File3', '{"party":{"_gold":5}}', Date.now());
    await store.writeShot(GAME, 'RPG File3', Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    const hist = (await call('GET', `/api/saves/history/${GAME}`)).data;
    assert.strictEqual(hist.slots.find((s) => s.key === 'RPG File3')?.shot, true);
    assert.ok(hist.slots.filter((s) => s.key !== 'RPG File3').every((s) => s.shot === false), 'у слотов без снимка — нет');
    const shot = await call('GET', `/api/saves/shot/${GAME}?key=${encodeURIComponent('RPG File3')}`);
    assert.deepStrictEqual([shot.status, shot.raw[0], shot.raw[1]], [200, 0xff, 0xd8]);
    assert.strictEqual((await call('GET', `/api/saves/shot/${GAME}?key=${encodeURIComponent('RPG File9')}`)).status, 404);
    assert.strictEqual((await call('GET', `/api/saves/shot/${GAME}`)).status, 404);
    assert.strictEqual((await call('GET', `/api/saves/shot/${GAME}?key=${encodeURIComponent('RPG File3')}`, { auth: false })).status, 401);
    await store.remove(GAME, 'RPG File3');
});
test('моменты в окне игры: список со снимками, подпись, убрать — только со входом', async () => {
    const marks = require('./src/routes/marks.js').store;
    const jpg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')}`;
    const { id } = await marks.create(GAME, { label: 'Ванная', map: 'Дом', value: '{"map":1}', thumb: jpg });
    let r = await call('GET', `/api/marks/${GAME}`);
    assert.deepStrictEqual(r.data.map((m) => [m.id, m.label, m.map, m.thumb]), [[id, 'Ванная', 'Дом', true]]);
    assert.ok(!('value' in r.data[0]), 'сам сейв в список не идёт');
    r = await call('GET', `/api/marks/${GAME}/${id}/thumb`);
    assert.deepStrictEqual([r.status, r.raw[0], r.raw[1]], [200, 0xff, 0xd8]);
    assert.strictEqual((await call('PATCH', `/api/marks/${GAME}/${id}`, { json: { label: 'После боя' } })).status, 200);
    assert.strictEqual((await call('GET', `/api/marks/${GAME}`)).data[0].label, 'После боя');
    assert.strictEqual((await call('PATCH', `/api/marks/${GAME}/${id}`, { json: {} })).status, 400);
    assert.strictEqual((await call('GET', `/api/marks/${GAME}/..%2F..%2Fx/thumb`)).status, 400);
    assert.strictEqual((await call('GET', `/api/marks/..%2Fx`)).status, 400);
    assert.strictEqual((await call('GET', `/api/marks/${GAME}`, { auth: false })).status, 401);
    assert.strictEqual((await call('DELETE', `/api/marks/${GAME}/${id}`)).status, 200);
    assert.deepStrictEqual((await call('GET', `/api/marks/${GAME}`)).data, []);
    assert.strictEqual((await call('DELETE', `/api/marks/${GAME}/${id}`)).status, 404);
    // Сколько можно — заголовками, тело остаётся массивом
    r = await call('GET', `/api/marks/${GAME}`);
    assert.deepStrictEqual([r.headers['x-marks-limit'], r.headers['x-shots-limit'], Array.isArray(r.data)], ['200', '300', true]);
    // Убрать и вернуть несколько сразу
    const two = [(await marks.create(GAME, { label: 'Раз', value: '{"a":1}', thumb: jpg })).id, (await marks.create(GAME, { label: 'Два', value: '{"a":2}', thumb: jpg })).id];
    r = await call('POST', `/api/marks/${GAME}/remove`, { json: { ids: [...two, 'nothing01'] } });
    assert.deepStrictEqual([r.status, r.data.removed], [200, two]);
    assert.deepStrictEqual((await call('GET', `/api/marks/${GAME}`)).data, []);
    r = await call('POST', `/api/marks/${GAME}/restore`, { json: { ids: [...two, 'nothing01'] } });
    assert.deepStrictEqual([r.status, r.data.restored, r.data.failed], [200, two, [{ id: 'nothing01', error: 'not-found' }]]);
    r = await call('POST', `/api/marks/${GAME}/restore`, { json: { ids: [two[0]] } });
    assert.deepStrictEqual([r.status, r.data.failed], [200, [{ id: two[0], error: 'not-found' }]], 'уже вернули — в корзине её нет');
    // Кривые id и пустой список — 400 на всё; без входа — 401
    for (const ids of [[], ['../x'], [5], 'x', Array.from({ length: 501 }, (_, i) => `id${String(i).padStart(6, '0')}`)]) {
        assert.strictEqual((await call('POST', `/api/marks/${GAME}/remove`, { json: { ids } })).status, 400);
    }
    assert.strictEqual((await call('POST', `/api/marks/${GAME}/restore`, { json: {} })).status, 400);
    // Полные 200: вернуть нельзя — 409; убрали и дописали ещё один — места нет
    const full = [];
    for (let i = 0; i < 200; i++) full.push((await marks.create(GAME, { label: `m${i}`, value: '{"a":1}', thumb: jpg })).id);
    assert.strictEqual((await call('POST', `/api/marks/${GAME}/remove`, { json: { ids: [full[0]] } })).status, 200);
    const extra = (await marks.create(GAME, { label: 'новый', value: '{"a":1}', thumb: jpg })).id;
    r = await call('POST', `/api/marks/${GAME}/restore`, { json: { ids: [full[0]] } });
    assert.deepStrictEqual([r.status, r.data.failed], [409, [{ id: full[0], error: 'too-many' }]]);
    await call('POST', `/api/marks/${GAME}/remove`, { json: { ids: [...full.slice(1), extra] } });
    assert.strictEqual((await call('POST', `/api/marks/${GAME}/remove`, { json: { ids: two }, auth: false })).status, 401);
    for (const m of (await call('GET', `/api/marks/${GAME}`)).data) await call('DELETE', `/api/marks/${GAME}/${m.id}`);
});
test('сервер игр: PATCH и DELETE момента по ключу записи (плашка после P); чужой ключ — 403; закреплённую не убрать (409)', async (t) => {
    const { send, keys } = await savesSetup(t);
    const made = async (extra) => JSON.parse((await send('POST', `/marks/${keys.vera}/${SAVE_GAME}`, { label: 'Первая', map: 'M', value: '{"p":1}', thumb: JPG, ...extra })).body).id;
    const id = await made();
    const label = async () => JSON.parse((await send('GET', `/marks/${keys.vera}/${SAVE_GAME}`)).body).find((m) => m.id === id)?.label;
    assert.strictEqual((await send('PATCH', `/marks/${keys.vera}/${SAVE_GAME}/${id}`, { label: ' После\nбоя ' })).status, 200);
    assert.strictEqual(await label(), 'После боя');
    assert.strictEqual((await send('PATCH', `/marks/${keys.vera}/${SAVE_GAME}/${id}`, {})).status, 400);
    assert.strictEqual((await send('PATCH', `/marks/${keys.vera}/${SAVE_GAME}/nothing01`, { label: 'x' })).status, 404);
    // Чужой ключ — другое хранилище и не его момент; битый — 403
    assert.strictEqual((await send('DELETE', `/marks/${keys.boris}/${SAVE_GAME}/${id}`)).status, 404);
    assert.strictEqual((await send('DELETE', `/marks/${'0'.repeat(48)}/${SAVE_GAME}/${id}`)).status, 403);
    assert.strictEqual((await send('PATCH', `/marks/${'0'.repeat(48)}/${SAVE_GAME}/${id}`, { label: 'x' })).status, 403);
    assert.strictEqual(await label(), 'После боя');
    assert.strictEqual((await send('DELETE', `/marks/${keys.vera}/${SAVE_GAME}/${id}`)).status, 200);
    assert.strictEqual(await label(), undefined);
    assert.strictEqual((await send('DELETE', `/marks/${keys.vera}/${SAVE_GAME}/${id}`)).status, 404);
    const pinned = await made({ kind: 'auto', why: 'choice', label: 'Выбор' });
    assert.strictEqual((await send('POST', `/marks/${keys.vera}/${SAVE_GAME}/${pinned}/pin`)).status, 200);
    assert.strictEqual((await send('DELETE', `/marks/${keys.vera}/${SAVE_GAME}/${pinned}`)).status, 409);
    // Точку перемотки (не закреплённую) плашка не убирает: корзины в окне нет
    const auto = await made({ kind: 'auto', why: 'scene', label: 'Сцена' });
    assert.strictEqual((await send('DELETE', `/marks/${keys.vera}/${SAVE_GAME}/${auto}`)).status, 409);
});
test('перевод игры: включили — у игры новый адрес и данные с переводом, открытая игра по старому адресу работает дальше; выключили — оригинал', async (t) => {
    const { createGameApp, gameKey, revOf } = require('./src/routes/play.js');
    const ID = 'Tl_Game';
    const data = path.join(root, ID, 'www', 'data');
    fs.mkdirSync(data, { recursive: true });
    // В index.html — тег ранней версии библиотеки: по такому адресу скрипта нет, из отданной страницы его убираем
    fs.writeFileSync(path.join(root, ID, 'www', 'index.html'), '<html><head>\n        <script type="text/javascript" src="../rpg-fixes.js"></script>\n</head><body></body></html>');
    fs.writeFileSync(path.join(data, 'System.json'), JSON.stringify({ terms: { commands: ['戦う'] } }));
    fs.writeFileSync(path.join(data, 'Map001.json'), JSON.stringify({ displayName: '', events: [null, { pages: [{ list: [{ code: 401, parameters: ['こんにちは'] }, { code: 0, parameters: [] }] }] }] }));
    fs.mkdirSync(path.join(root, ID, 'www', 'js'), { recursive: true });
    fs.writeFileSync(path.join(root, ID, 'www', 'js', 'plugins.js'), 'var $plugins = [{"name":"Menu","status":true,"parameters":{"Help Text":"こんにちは"}}];');
    // Размер задан сразу: у готовой игры без размера первый же список через секунду взвешивает её папку
    // и меняет список (library-changed), а это ломало сравнения списков в соседних тестах. Игру и папку
    // убираем: после теста она никому не нужна
    t.after(async () => {
        await dbService.get().run('DELETE FROM games WHERE id = ?', [ID]);
        await dbService.get().run('DELETE FROM game_translation WHERE id = ?', [ID]);
        fs.rmSync(path.join(root, ID), { recursive: true, force: true });
    });
    await dbService.get().run("INSERT INTO games (id, title, ready, size) VALUES (?, 'Tl', 1, 1024)", [ID]);

    const gameApp = createGameApp({ secret: () => dbService.getSessionToken(), store: { list: async () => [] }, publicDir: path.join(__dirname, 'public') });
    const gameServer = gameApp.listen(0, '127.0.0.1');
    await new Promise((r) => gameServer.once('listening', r));
    const get = (url) => new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: gameServer.address().port, path: url }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
        }).on('error', reject);
    });
    const url = async (file) => `/g/${gameKey(dbService.getSessionToken(), ID, await revOf(ID))}/${ID}/www/data/${file}`;
    try {
        const plain = await url('Map001.json');
        assert.match((await get(plain)).body, /こんにちは/);

        // Ключей служб нет — перевод включается, но переводить нечем; перевод строки — из своего файла
        const on = await call('POST', `/api/games/${ID}/translation`, { json: { lang: 'en' } });
        assert.deepStrictEqual([on.status, on.data.lang], [200, 'en']);
        // Сначала в словарь — стандартные слова (без службы), потом выясняется, что службы нет
        let err = '';
        for (let i = 0; i < 40 && !err; i++) {
            await new Promise((r) => setTimeout(r, 50));
            err = (await call('GET', `/api/games/${ID}/translation`)).data.error;
        }
        assert.strictEqual(err, 'no-engine');
        const imported = await call('POST', `/api/games/${ID}/translation/import`, { json: { lang: 'en', content: JSON.stringify({ 'こんにちは': 'Hello', '戦う': 'Fight' }) } });
        assert.deepStrictEqual([imported.status, imported.data.matched, imported.data.total], [200, 2, 2]);

        const translated = await url('Map001.json');
        assert.notStrictEqual(translated, plain, 'у переведённой игры другой адрес');
        const res = await get(translated);
        assert.deepStrictEqual([res.status, JSON.parse(res.body).events[1].pages[0].list[0].parameters[0], res.headers['cache-control']], [200, 'Hello', 'no-cache']);
        assert.strictEqual(JSON.parse((await get(await url('System.json'))).body).terms.commands[0], 'Fight');
        // Прежний адрес — у игры, открытой до включения перевода: файлы и сохранения по нему не отказывают
        const old = await get(plain);
        assert.deepStrictEqual([old.status, JSON.parse(old.body).events[1].pages[0].list[0].parameters[0]], [200, 'Hello'], 'старый адрес работает — уже с переводом');
        const savesKey = plain.split('/')[2];
        assert.strictEqual((await get(`/saves/${savesKey}/${ID}`)).status, 200, 'сохранения по старому адресу — тоже');
        // plugins.js — тоже через перевод (подписи меню из параметров), не в кэш надолго
        const pjs = await get(`/g/${gameKey(dbService.getSessionToken(), ID, await revOf(ID))}/${ID}/www/js/plugins.js`);
        assert.deepStrictEqual([pjs.status, pjs.headers['cache-control'], /javascript/.test(pjs.headers['content-type'])], [200, 'no-cache', true]);
        assert.match(pjs.body, /"Help Text":"Hello"/);
        // Игра просит звук по переведённому имени — сервер игр отдаёт настоящий файл, а не пустоту
        fs.mkdirSync(path.join(root, ID, 'www', 'audio', 'se'), { recursive: true });
        fs.writeFileSync(path.join(root, ID, 'www', 'audio', 'se', 'クリック.ogg'), 'OGG');
        await dbService.get().run("INSERT OR REPLACE INTO translations (src, lang, text) VALUES ('クリック', 'en', 'Click')");
        const translateService = require('./src/services/translate.js');
        translateService.version++;
        translateService.cache.clear();
        const snd = await get(`/g/${gameKey(dbService.getSessionToken(), ID, await revOf(ID))}/${ID}/www/audio/se/Click.ogg`);
        assert.deepStrictEqual([snd.status, snd.body], [200, 'OGG']);
        // Перевод только для экрана — рядом со страницей игры; без перевода его нет
        const dd = await get(`/g/${gameKey(dbService.getSessionToken(), ID, await revOf(ID))}/${ID}/www/mimikin-tl.json`);
        assert.deepStrictEqual([dd.status, dd.headers['cache-control'], typeof JSON.parse(dd.body)], [200, 'no-cache', 'object']);
        // В страницу игры — язык перевода: rpg-fixes переносит длинные строки
        const page = (await get(`/g/${gameKey(dbService.getSessionToken(), ID, await revOf(ID))}/${ID}/www/index.html`)).body;
        assert.match(page, /"tl":"en"/);
        assert.deepStrictEqual(page.match(/<script[^>]*rpg-fixes\.js[^>]*>/g).map((x) => /src="([^"?]*)/.exec(x)[1]), ['/rpg-fixes.js'], 'наш скрипт — один, прежнего тега нет');
        // Версия rpg-fixes в адресе — по содержимому его и того, что он грузит с той же версией (routes/play.js, SCRIPTS): обновление,
        // в котором эти файлы не менялись, адреса не меняет, и браузер берёт их из кэша
        const sha = require('crypto').createHash('sha256');
        for (const f of ['rpg-fixes.js', 'cheats.js', 'together-host.js', 'ghosts.js']) sha.update(f).update('\0').update(fs.existsSync(path.join(__dirname, 'public', f)) ? fs.readFileSync(path.join(__dirname, 'public', f)) : '').update('\0');
        assert.match(page, new RegExp(`rpg-fixes\\.js\\?v=${sha.digest('hex').slice(0, 12)}"`));
        // Шрифт переведённого текста: два файла из списка, остальное в /fonts/ — нет
        const font = await get('/fonts/mplus-rounded-1c-cyrillic-500.woff2');
        assert.deepStrictEqual([font.status, font.headers['content-type']], [200, 'font/woff2']);
        assert.strictEqual((await get('/fonts/OFL-M-PLUS-Rounded-1c.txt')).status, 404);

        await call('POST', `/api/games/${ID}/translation`, { json: { lang: '' } });
        const back = await url('Map001.json');
        assert.strictEqual(back, plain, 'выключили — прежний адрес');
        assert.match((await get(back)).body, /こんにちは/);
        assert.doesNotMatch((await get(`/g/${gameKey(dbService.getSessionToken(), ID, await revOf(ID))}/${ID}/www/index.html`)).body, /"tl":/, 'без перевода rpg-fixes не трогает шрифт и строки');
        assert.strictEqual((await get(`/g/${gameKey(dbService.getSessionToken(), ID, await revOf(ID))}/${ID}/www/mimikin-tl.json`)).status, 404);
        assert.strictEqual((await call('POST', `/api/games/${ID}/translation`, { json: { lang: 'xx' } })).status, 400);
        assert.strictEqual((await call('POST', '/api/games/No_Such_Game/translation/import', { json: { lang: 'en', content: '{"a":"b"}' } })).status, 404);
        // Оценка, проверка, исправление: игры нет — 404; перевод выключен — проверять нечего (409)
        assert.strictEqual((await call('GET', '/api/games/No_Such_Game/translation/estimate?lang=en')).status, 404);
        assert.strictEqual((await call('GET', '/api/games/No_Such_Game/translation/check')).status, 404);
        assert.strictEqual((await call('POST', '/api/games/No_Such_Game/translation/fix')).status, 404);
        assert.strictEqual((await call('GET', `/api/games/${ID}/translation/check`)).status, 409);
        const est = await call('GET', `/api/games/${ID}/translation/estimate?lang=ru`);
        assert.deepStrictEqual([est.status, est.data.total, est.data.engine], [200, 2, '']);
        // Ключ открывает только папку своей игры: ни файла рядом с играми (там база библиотеки), ни чужой игры
        fs.writeFileSync(path.join(root, 'secret.txt'), 'x');
        const base = `/g/${gameKey(dbService.getSessionToken(), ID, await revOf(ID))}/${ID}`;
        for (const bad of ['/..%2fsecret.txt', '/www/..%2f..%2fsecret.txt', '/%2e%2e/secret.txt', '/..%5csecret.txt', `/..%2f${GAME}%2f`]) {
            assert.strictEqual((await get(base + bad)).status, 403, bad);
        }
    } finally {
        gameServer.close();
    }
});
test('текст на картинках: без службы распознавания блок скрыт; заплатка подписи — рядом со страницей игры, надолго', async (t) => {
    const { createGameApp, gameKey, revOf } = require('./src/routes/play.js');
    const pictureService = require('./src/services/pictures.js');
    const ID = 'Pic_Game';
    fs.mkdirSync(path.join(root, ID, 'www', 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, ID, 'www', 'index.html'), '<html><body></body></html>');
    fs.writeFileSync(path.join(root, ID, 'www', 'data', 'System.json'), JSON.stringify({ terms: { commands: ['戦う'] } }));
    // Размер задан и всё убирается после теста — по той же причине, что у игры «Tl_Game» выше
    t.after(async () => {
        await dbService.get().run('DELETE FROM games WHERE id = ?', [ID]);
        await dbService.get().run('DELETE FROM picture_patches WHERE hash = ?', ['ab'.repeat(20)]);
        fs.rmSync(path.join(root, ID), { recursive: true, force: true });
    });
    await dbService.get().run("INSERT INTO games (id, title, ready, size) VALUES (?, 'Pic', 1, 1024)", [ID]);
    const url = pictureService.url;
    pictureService.url = '';
    try {
        const st = await call('GET', `/api/games/${ID}/pictures`);
        assert.deepStrictEqual([st.status, st.data.configured, st.data.available], [200, false, false]);
        assert.strictEqual((await call('POST', `/api/games/${ID}/pictures`, { json: { scope: 'ui' } })).status, 503, 'без службы — не начинается');
        assert.strictEqual((await call('GET', '/api/games/Nope/pictures')).status, 404);
    } finally {
        pictureService.url = url;
    }

    const png = Buffer.from('89504E470D0A1A0A0000000D49484452', 'hex');
    const hash = 'ab'.repeat(20);
    await dbService.get().run('INSERT OR REPLACE INTO picture_patches (hash, png) VALUES (?, ?)', [hash, png]);
    const gameApp = createGameApp({ secret: () => dbService.getSessionToken(), store: { list: async () => [] }, publicDir: path.join(__dirname, 'public') });
    const gameServer = gameApp.listen(0, '127.0.0.1');
    await new Promise((r) => gameServer.once('listening', r));
    const get = (u) => new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: gameServer.address().port, path: u }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        }).on('error', reject);
    });
    try {
        const base = `/g/${gameKey(dbService.getSessionToken(), ID, await revOf(ID))}/${ID}/www/mimikin-tl/patch`;
        const r = await get(`${base}/${hash}.png`);
        assert.deepStrictEqual([r.status, r.headers['content-type'], /immutable/.test(r.headers['cache-control'])], [200, 'image/png', true]);
        assert.ok(r.body.equals(png));
        assert.strictEqual((await get(`${base}/${'cd'.repeat(20)}.png`)).status, 404);
        // Чит-меню — своё (cheats.js); прежнего чужого плагина больше нет
        // Без версии — на сутки; с версией (rpg-fixes грузит его со своей ?v=) — надолго: обновление — новый адрес
        const plainCheats = await get('/cheats.js');
        const versioned = await get('/cheats.js?v=123');
        assert.deepStrictEqual([plainCheats.status, /max-age=86400/.test(plainCheats.headers['cache-control']), versioned.status, /immutable/.test(versioned.headers['cache-control'])],
            [200, true, 200, true]);
        for (const old of ['/Cheat_Menu.js', '/Cheat_Menu.css']) assert.strictEqual((await get(old)).status, 404, old);
        // Для экрана «Картинки» — та же заплатка через библиотеку (вход по сессии)
        const lib = await call('GET', `/api/games/pictures/patch/${hash}`);
        assert.strictEqual(lib.status, 200);
    } finally {
        gameServer.close();
    }
});
// Архив игры: ZIP без сжатия с заранее известной длиной. Папка игры — во временной папке теста, в настоящих играх ничего не пишется
test('архив игры: длина известна заранее и сходится с байтами, имена и содержимое целы, чужое не попадает, больше двух сразу — 429', async () => {
    const { execFileSync } = require('child_process');
    const ID = 'Archive_Game';
    const dir = path.join(root, ID);
    const big = require('crypto').randomBytes(3 * 1024 * 1024 + 17);
    const jp = 'ファイル 日本語.txt';
    fs.mkdirSync(path.join(dir, 'www', 'audio'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'www', 'empty'));
    fs.writeFileSync(path.join(dir, 'www', 'index.html'), '<!doctype html><title>A</title>');
    fs.writeFileSync(path.join(dir, 'www', 'audio', jp), 'こんにちは');
    fs.writeFileSync(path.join(dir, 'www', 'big.bin'), big);
    fs.writeFileSync(path.join(dir, 'zero.dat'), '');
    // Ссылка на файл вне игры: в архив не идёт
    fs.symlinkSync(outside, path.join(dir, 'www', 'leak.png'));
    await dbService.get().run(
        `INSERT INTO games (id, title, cover, tags, description, rating, lastPlayed, addedAt, scraped, ready, size, meta_status)
         VALUES (?, 'Игра: «Архив» / test', '', '[]', '', 0, 0, ?, 1, 1, 1024, 'ok')`, [ID, Date.now()]);

    const get = (url, { hold = false, method = 'GET', auth = true } = {}) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: url, method, headers: auth ? { cookie: `${COOKIE}=${cookie}` } : {} }, (res) => {
            if (hold) return resolve({ res, req });
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ res, body: Buffer.concat(chunks) }));
        });
        req.on('error', reject);
        req.end();
    });

    assert.strictEqual((await get(`/api/games/${ID}/archive`, { auth: false })).res.statusCode, 401);
    assert.strictEqual((await get('/api/games/No_Such_Game/archive')).res.statusCode, 404);

    const { res, body } = await get(`/api/games/${ID}/archive`);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.headers['content-type'], 'application/zip');
    assert.strictEqual(res.headers['cache-control'], 'no-store');
    assert.strictEqual(Number(res.headers['content-length']), body.length, 'Content-Length равен числу полученных байт');
    assert.match(res.headers['content-disposition'], /^attachment; filename="[\x20-\x7e]+\.zip"; filename\*=UTF-8''.+\.zip$/);
    assert.ok(!/[\/:"]/.test(decodeURIComponent(res.headers['content-disposition'].split("UTF-8''")[1])), 'в имени файла нет символов, запрещённых в Windows');

    // HEAD отдаёт ту же длину без тела
    const head = await get(`/api/games/${ID}/archive`, { method: 'HEAD' });
    assert.strictEqual(Number(head.res.headers['content-length']), body.length);

    // Без 7zz (в CI его нет) — хотя бы запись конца архива на месте
    assert.strictEqual(body.readUInt32LE(body.length - 22), 0x06054b50, 'в конце потока стоит запись EOCD');
    assert.match(decodeURIComponent(res.headers['content-disposition'].split("UTF-8''")[1]), /^Игра «Архив» test\.zip$/, 'имя файла из показываемого названия');

    if (hasSevenZip()) {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-zip-'));
        try {
            const zip = path.join(tmp, 'a.zip');
            fs.writeFileSync(zip, body);
            const sevenZ = (...a) => execFileSync('7zz', [...a, '-sccUTF-8'], { encoding: 'utf8' });
            assert.match(sevenZ('t', zip), /Everything is Ok/);
            const names = sevenZ('l', '-slt', zip);
            assert.ok(names.includes(`Path = ${ID}/www/audio/${jp}`), 'японское имя дошло как есть');
            assert.ok(names.includes(`Path = ${ID}/www/empty`), 'пустая папка на месте');
            assert.ok(!names.includes('leak.png'), 'ссылка за пределы игры не попала в архив');
            const out = path.join(tmp, 'out');
            sevenZ('x', zip, `-o${out}`, '-y');
            assert.ok(fs.readFileSync(path.join(out, ID, 'www', 'big.bin')).equals(big));
            assert.strictEqual(fs.readFileSync(path.join(out, ID, 'www', 'audio', jp), 'utf8'), 'こんにちは');
            assert.strictEqual(fs.readFileSync(path.join(out, ID, 'www', 'index.html'), 'utf8'), '<!doctype html><title>A</title>');
            assert.strictEqual(fs.statSync(path.join(out, ID, 'zero.dat')).size, 0);
            assert.ok(fs.statSync(path.join(out, ID, 'www', 'empty')).isDirectory());
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }

    // Два архива сразу — предел: третий получает 429, а когда клиенты ушли, место освобождается.
    // Файл больше сетевых буферов, поэтому ответ стоит на паузе и держит место
    fs.writeFileSync(path.join(dir, 'www', 'huge.bin'), Buffer.alloc(48 * 1024 * 1024, 7));
    const a = await get(`/api/games/${ID}/archive`, { hold: true });
    const b = await get(`/api/games/${ID}/archive`, { hold: true });
    a.res.pause(); b.res.pause();
    const third = await get(`/api/games/${ID}/archive`);
    assert.strictEqual(third.res.statusCode, 429);
    assert.match(JSON.parse(third.body).error, /подождите/);
    a.req.destroy(); b.req.destroy();
    let freed = false;
    for (let i = 0; i < 50 && !freed; i++) {
        freed = (await get(`/api/games/${ID}/archive`, { method: 'HEAD' })).res.statusCode === 200;
        if (!freed) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(freed, 'после ухода клиентов место под архив освободилось');

    // Застывшая загрузка (клиент на паузе) не держит место вечно: без передачи байт ответ закрывается
    const gameArchive = require('./src/services/gameArchive.js');
    gameArchive.state.idleMs = 400;
    try {
        const c = await get(`/api/games/${ID}/archive`, { hold: true });
        const d = await get(`/api/games/${ID}/archive`, { hold: true });
        c.res.pause(); d.res.pause();
        let freedIdle = false;
        for (let i = 0; i < 60 && !freedIdle; i++) {
            freedIdle = (await get(`/api/games/${ID}/archive`, { method: 'HEAD' })).res.statusCode === 200;
            if (!freedIdle) await new Promise((r) => setTimeout(r, 100));
        }
        c.req.destroy(); d.req.destroy();
        assert.ok(freedIdle, 'застывшие загрузки закрыты по сроку, места свободны');
    } finally {
        gameArchive.state.idleMs = 5 * 60 * 1000;
    }
});
// Читает zip64-архив нашего устройства в самом тесте (7zz в CI нет): имя -> содержимое
function readZip(buf) {
    const eocd64 = buf.length - 22 - 20 - 56;
    assert.strictEqual(buf.readUInt32LE(eocd64), 0x06064b50, 'запись ZIP64 на месте');
    const count = Number(buf.readBigUInt64LE(eocd64 + 32));
    let at = Number(buf.readBigUInt64LE(eocd64 + 48));
    const files = new Map();
    for (let i = 0; i < count; i++) {
        assert.strictEqual(buf.readUInt32LE(at), 0x02014b50);
        const crc = buf.readUInt32LE(at + 16);
        const nl = buf.readUInt16LE(at + 28);
        const name = buf.toString('utf8', at + 46, at + 46 + nl);
        const x = at + 46 + nl;
        const size = Number(buf.readBigUInt64LE(x + 4));
        const off = Number(buf.readBigUInt64LE(x + 20));
        const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
        const data = buf.subarray(start, start + size);
        assert.strictEqual(require('zlib').crc32(data), crc, `CRC ${name}`);
        files.set(name, data);
        at = x + buf.readUInt16LE(at + 30);
    }
    return files;
}
test('архив игры с сейвами: сейвы Mimikin лежат там, где их читает движок, заменяют файл игры, длина сходится', async () => {
    const ID = 'Archive_Saves_Game';
    const dir = path.join(root, ID);
    const savesDir = path.join(root, '_saves', ID);
    fs.mkdirSync(path.join(dir, 'www', 'save'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'www', 'index.html'), '<title>A</title>');
    fs.writeFileSync(path.join(dir, 'www', 'save', 'file1.rpgsave'), 'старый сейв из папки игры');
    fs.writeFileSync(path.join(dir, 'www', 'save', 'file2.rpgsave'), 'второй из папки игры');
    fs.mkdirSync(savesDir, { recursive: true });
    const put = (key, v) => fs.writeFileSync(path.join(savesDir, `${encodeURIComponent(key)}.json`), v);
    put('RPG File1', 'сейв Mimikin 1');
    put('RPG Global', 'глобальный');
    put('RPG File1bak', 'копия слота');
    put('MZ_file3', 'mz');
    await dbService.get().run(
        `INSERT INTO games (id, title, cover, tags, description, rating, lastPlayed, addedAt, scraped, ready, size, meta_status)
         VALUES (?, 'Saves Game', '', '[]', '', 0, 0, ?, 1, 1, 1024, 'ok')`, [ID, Date.now()]);
    const fetchZip = (url, method = 'GET') => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: url, method, headers: { cookie: `${COOKIE}=${cookie}` } }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ res, body: Buffer.concat(chunks) }));
        });
        req.on('error', reject);
        req.end();
    });

    assert.deepStrictEqual((await call('GET', `/api/games/${ID}/archive-info`)).data, { saves: 3 }, 'считаются слоты и общие файлы, копия слота нет');
    assert.deepStrictEqual((await call('GET', '/api/games/Archive_Game/archive-info')).data, { saves: 0 });

    const plain = await fetchZip(`/api/games/${ID}/archive`);
    const plainFiles = readZip(plain.body);
    assert.strictEqual(plainFiles.get(`${ID}/www/save/file1.rpgsave`).toString(), 'старый сейв из папки игры', 'без ?saves=1 — только файлы игры');
    assert.ok(![...plainFiles.keys()].some((n) => n.endsWith('.rmmzsave')));

    const withSaves = await fetchZip(`/api/games/${ID}/archive?saves=1`);
    assert.strictEqual(Number(withSaves.res.headers['content-length']), withSaves.body.length, 'длина учитывает сейвы');
    const head = await fetchZip(`/api/games/${ID}/archive?saves=1`, 'HEAD');
    assert.strictEqual(Number(head.res.headers['content-length']), withSaves.body.length);
    const files = readZip(withSaves.body);
    const text = (n) => files.get(`${ID}/${n}`)?.toString();
    assert.strictEqual(text('www/save/file1.rpgsave'), 'сейв Mimikin 1', 'сейв Mimikin заменил файл игры');
    assert.strictEqual(text('www/save/file2.rpgsave'), 'второй из папки игры', 'чужие файлы остались');
    assert.strictEqual(text('www/save/global.rpgsave'), 'глобальный');
    assert.strictEqual(text('www/save/file3.rmmzsave'), 'mz');
    assert.ok(![...files.keys()].some((n) => /bak/i.test(n)), 'копия слота не попала');
    assert.strictEqual([...files.keys()].filter((n) => n.toLowerCase() === `${ID}/www/save/file1.rpgsave`.toLowerCase()).length, 1, 'одноимённых записей нет');

    // Игра без папки www: save/ рядом с index.html
    fs.mkdirSync(path.join(root, 'Archive_Flat'));
    fs.writeFileSync(path.join(root, 'Archive_Flat', 'index.html'), 'x');
    fs.mkdirSync(path.join(root, '_saves', 'Archive_Flat'), { recursive: true });
    fs.writeFileSync(path.join(root, '_saves', 'Archive_Flat', `${encodeURIComponent('MZ_file1')}.json`), 'flat');
    await dbService.get().run(
        `INSERT INTO games (id, title, cover, tags, description, rating, lastPlayed, addedAt, scraped, ready, size, meta_status)
         VALUES ('Archive_Flat', 'Flat', '', '[]', '', 0, 0, ?, 1, 1, 1, 'ok')`, [Date.now()]);
    const flat = readZip((await fetchZip('/api/games/Archive_Flat/archive?saves=1')).body);
    assert.strictEqual(flat.get('Archive_Flat/save/file1.rmmzsave')?.toString(), 'flat');
});
test('сцены библиотеки: вход, отбор из запроса, игра, очередь, сбой без путей', async () => {
    const ls = require('./src/services/libraryScenes.js');
    assert.strictEqual((await call('GET', '/api/scenes', { auth: false })).status, 401);
    for (const bad of ['..', 'a%2Fb']) assert.deepStrictEqual((await call('GET', `/api/scenes?game=${bad}`)).data, { error: 'bad-game' }, bad);
    // Настоящий ответ: форма
    const real = await call('GET', '/api/scenes');
    assert.strictEqual(real.status, 200);
    assert.ok(Array.isArray(real.data.games) && typeof real.data.total === 'number' && real.data.counts, JSON.stringify(real.data));
    let seen = null;
    try {
        ls.list = async (ids, opts) => { seen = { ids, ...opts }; return { total: 0, counts: { all: 0, scenes: 0, dialogue: 0 }, games: [] }; };
        ls.queue = async (ids, opts) => { seen = { ids, ...opts, queue: true }; return { queue: [], more: false }; };
        await call('GET', `/api/scenes?kind=dialogue&voice=1&anim=0&per=99&game=${GAME}`);
        assert.deepStrictEqual([seen.kind, seen.voice, seen.anim, seen.per, seen.game, seen.ids.includes(GAME)], ['dialogue', true, false, 12, GAME, true]);
        await call('GET', '/api/scenes?kind=evil&per=abc');
        assert.deepStrictEqual([seen.kind, seen.per], ['', 4], 'неизвестная вкладка — все, по умолчанию — 4 сцены на игру');
        assert.deepStrictEqual((await call('GET', '/api/scenes?queue=random&kind=scenes')).data, { queue: [], more: false });
        assert.deepStrictEqual([seen.queue, seen.random, seen.kind], [true, true, 'scenes']);
        await call('GET', '/api/scenes?queue=order&from=300');
        assert.deepStrictEqual([seen.random, seen.from], [false, 300]);
        await call('GET', '/api/scenes?queue=order&from=-5');
        assert.strictEqual(seen.from, 0);
        // Сбой — общий код, а не текст ошибки (в нём бывают пути на диске)
        ls.list = async () => { throw new Error('/srv/секретный/путь'); };
        const err = console.error;
        console.error = () => {};
        try { assert.deepStrictEqual(await call('GET', '/api/scenes').then((r) => [r.status, r.data]), [500, { error: 'scenes-failed' }]); } finally { console.error = err; }
    } finally {
        // Свои свойства поверх методов класса — убрать, методы снова из класса
        delete ls.list;
        delete ls.queue;
    }
});
test('подбор «Во что поиграть?»: вход, форма ответа, «не интересно» и отмена, перевод как причина', async (t) => {
    for (const [method, url] of [['GET', '/api/recommend/library'], ['POST', '/api/recommend/dismiss'], ['GET', '/api/recommend/dismissed'], ['DELETE', '/api/recommend/dismissed']]) {
        assert.strictEqual((await call(method, url, { auth: false, json: method === 'POST' ? { key: 'x' } : undefined })).status, 401, `${method} ${url} без входа`);
    }
    const db = dbService.get();
    const insert = (id) => db.run(`INSERT INTO games (id, title, tags, addedAt, scraped, ready, meta_status) VALUES (?, ?, '["fantasy"]', ?, 1, 1, 'ok')`, [id, id, Date.now()]);
    await insert('Rec_Short');
    await insert('Rec_Long');
    await db.run("UPDATE games SET playtime = 7200, lastPlayed = ? WHERE id = 'Rec_Long'", [Date.now() - 30 * 86400000]);
    const warn = t.mock.method(console, 'warn', () => {});
    try {
        const all = await call('GET', '/api/recommend/library');
        assert.strictEqual(all.status, 200);
        assert.deepStrictEqual(Object.keys(all.data).sort(), ['cold', 'items', 'resume', 'total']);
        const short = all.data.items.find((x) => x.id === 'Rec_Short');
        assert.deepStrictEqual(Object.keys(short).sort(), ['id', 'reasons', 'score'], 'игру клиент уже знает — только номер, балл и причины');
        assert.deepStrictEqual(short.reasons.find((r) => r.code === 'tags-like').params.tags, ['fantasy']);
        assert.deepStrictEqual(all.data.resume.find((x) => x.id === 'Rec_Long').reasons[0].code, 'left');
        assert.ok(!all.data.items.some((x) => x.id === 'Rec_Long'));

        const hide = await call('POST', '/api/recommend/dismiss', { json: { key: 'Rec_Short' } });
        assert.deepStrictEqual([hide.status, hide.data], [200, { ok: true, dismissed: 1 }]);
        const after = (await call('GET', '/api/recommend/library')).data;
        assert.ok(!after.items.some((x) => x.id === 'Rec_Short'));
        assert.deepStrictEqual((await call('POST', '/api/recommend/dismiss', { json: { key: 'Rec_Short', undo: true } })).data, { ok: true, dismissed: 0 });
        assert.ok((await call('GET', '/api/recommend/library')).data.items.some((x) => x.id === 'Rec_Short'));
        // Тост с отменой пропущен: из Настроек видно, сколько скрыто, и возвращается всё разом
        await call('POST', '/api/recommend/dismiss', { json: { key: 'Rec_Short' } });
        assert.deepStrictEqual((await call('GET', '/api/recommend/dismissed')).data, { count: 1 });
        assert.deepStrictEqual((await call('DELETE', '/api/recommend/dismissed')).data, { ok: true, dismissed: 0 });
        assert.deepStrictEqual((await call('GET', '/api/recommend/dismissed')).data, { count: 0 });
        assert.ok((await call('GET', '/api/recommend/library')).data.items.some((x) => x.id === 'Rec_Short'));
        for (const key of ['../evil', 'itch:abc', 'No_Such_Game']) {
            const bad = await call('POST', '/api/recommend/dismiss', { json: { key } });
            assert.deepStrictEqual([bad.status, bad.data.reason], [400, 'bad-key'], key);
        }

        // Перевод здесь — причина только у законченного: язык в строке появляется уже при включении
        for (const id of ['Rec_Tl_Done', 'Rec_Tl_Queued', 'Rec_Tl_Paused']) await insert(id);
        await db.run(`UPDATE games SET text_lang = '{"main":"ja","langs":["ja"]}' WHERE id LIKE 'Rec_Tl_%'`);
        await db.run("INSERT INTO game_translation (id, lang, state, done, total) VALUES ('Rec_Tl_Done', 'ru', 'done', 10, 10), ('Rec_Tl_Queued', 'ru', 'queued', 0, 10), ('Rec_Tl_Paused', 'ru', 'paused', 5, 10)");
        await db.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('known_langs', '["ru"]')`);
        const translatedHere = (await call('GET', '/api/recommend/library')).data.items.filter((x) => x.reasons.some((r) => r.code === 'translation' && r.params.site === 'mimikin'));
        assert.deepStrictEqual(translatedHere.map((x) => x.id), ['Rec_Tl_Done']);
        await db.run("DELETE FROM settings WHERE key = 'known_langs'");
    } finally {
        warn.mock.restore();
        await db.run("DELETE FROM games WHERE id IN ('Rec_Short', 'Rec_Long') OR id LIKE 'Rec_Tl_%'");
        await db.run("DELETE FROM game_translation WHERE id LIKE 'Rec_Tl_%'");
        await db.run("DELETE FROM settings WHERE key IN ('recommend_dismissed', 'known_langs')");
    }
});
// ============================================================================
// Личное у людей: заметки, оценки, подборки, избранное и список желаний владельца до них не доходят, и наоборот
// ============================================================================
async function personalSetup(t) {
    // Начинаем с чистого: от соседних тестов в списке желаний и избранном могли остаться записи
    const clean = async () => {
        const db = dbService.get();
        for (const table of ['user_games', 'user_wishlist', 'user_gallery_favorites']) await db.run(`DELETE FROM ${table}`);
        await db.run('DELETE FROM wishlist');
        await db.run('DELETE FROM gallery_favorites');
        await db.run("DELETE FROM settings WHERE key IN ('favorite_tags', 'hidden_tags', 'known_langs', 'recommend_dismissed')");
        await db.run("UPDATE games SET rating = 0, status = '', favorite = 0, notes = '', lists = '[]', lastPlayed = 0, playtime = 0 WHERE id = ?", [GAME]);
        await redisClient.del('api:games:list');
    };
    await clean();
    t.after(async () => { await clean(); await dropUsers(); });
    access.flags.accountsOn = true;
    await addUser('Vera', 'vera-pass-1');
    return cookieFrom(await loginAs('Vera', 'vera-pass-1')).value;
}
const OWNER_NOTE = 'owner-secret-note';
// Игры из «Найти»: ключ списка желаний — «itch:» и адрес игры
const WISH = (name) => ({ source: 'itch', url: `https://moon-studio.itch.io/${name}`, title: name });
const WISH_KEY = (name) => `itch:https://moon-studio.itch.io/${name}`;
test('личное: записи человека не меняют строку владельца, записи владельца не доходят до человека, ответ владельца не зависит от чужих строк', async (t) => {
    const vera = await personalSetup(t);
    const as = (value) => (value ? withCookie(value) : {});
    const db = dbService.get();
    // Картинка в галерее игры: избранное принимает только файл из оглавления
    const www = path.join(root, GAME, 'www');
    fs.mkdirSync(path.join(www, 'img', 'pictures'), { recursive: true });
    fs.writeFileSync(path.join(www, 'img', 'pictures', 'mine.png'), PNG);
    const gallery = require('./src/services/gallery.js');
    await gallery.forget(GAME);
    await gallery.build(GAME).promise;
    const FILE = 'img/pictures/mine.png';

    // Владелец: всё личное заполнено, включая теги и «не интересно»
    const meta = await call('POST', `/api/games/${GAME}/meta`, { json: { rating: 5, status: 'done', favorite: true, notes: OWNER_NOTE, lists: ['Owner list'], lastPlayed: 1700000000000 } });
    assert.strictEqual(meta.status, 200);
    await db.run('UPDATE games SET playtime = 7200 WHERE id = ?', [GAME]);
    await db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('favorite_tags', ?), ('hidden_tags', ?), ('known_langs', ?), ('recommend_dismissed', ?)",
        [JSON.stringify(['pixel art']), JSON.stringify(['horror']), JSON.stringify(['ru']), JSON.stringify(['itch:1'])]);
    assert.strictEqual((await call('PUT', '/api/favorites', { json: { game: GAME, file: FILE, kind: 'cg' } })).status, 200);
    assert.strictEqual((await call('POST', '/api/wishlist', { json: WISH('owner-wish') })).status, 200);
    const snapshot = async () => JSON.stringify([
        await db.get('SELECT * FROM games WHERE id = ?', [GAME]), await db.all('SELECT * FROM wishlist'), await db.all('SELECT * FROM gallery_favorites'),
        await db.all("SELECT * FROM settings WHERE key IN ('favorite_tags', 'hidden_tags', 'known_langs', 'recommend_dismissed') ORDER BY key"),
    ]);
    const ownerList = async () => { await redisClient.del('api:games:list'); return (await call('GET', '/api/games')).raw; };
    const before = await snapshot();
    const listBefore = await ownerList();
    assert.ok(listBefore.toString().includes(OWNER_NOTE));

    // Человек до своих записей видит игру без чужого личного
    const empty = (await call('GET', '/api/games', as(vera))).data.find((g) => g.id === GAME);
    assert.deepStrictEqual([empty.id, empty.rating, empty.status, empty.favorite, empty.notes, empty.lists, empty.playtime, empty.lastPlayed, empty.progress, empty.shelfMatch],
        [GAME, 0, '', false, '', [], 0, 0, null, null]);
    const everything = [
        (await call('GET', '/api/games', as(vera))).raw, (await call('GET', '/api/wishlist', as(vera))).raw, (await call('GET', '/api/favorites', as(vera))).raw,
        (await call('GET', '/api/recommend/library', as(vera))).raw, (await call('GET', '/api/recommend/modes', as(vera))).raw, (await call('GET', `/api/gallery/${GAME}/tags`, as(vera))).raw,
    ].join('\n');
    for (const secret of [OWNER_NOTE, 'Owner list', 'owner-wish', 'fantasy', 'horror']) assert.ok(!everything.includes(secret), `человек не видит: ${secret}`);
    assert.deepStrictEqual((await call('GET', '/api/wishlist', as(vera))).data, { items: [] });
    assert.deepStrictEqual((await call('GET', '/api/favorites', as(vera))).data, []);
    // Остальные поля игры у человека те же, что у владельца
    const same = (a, b) => { const { rating, status, favorite, notes, lists, playtime, lastPlayed, progress, shelfMatch, ...rest } = a; void rating; void status; void favorite; void notes; void lists; void playtime; void lastPlayed; void progress; void shelfMatch; return rest; };
    assert.deepStrictEqual(same(empty), same(JSON.parse(listBefore).find((g) => g.id === GAME)));

    // Записи человека: заметка, оценка, статус, подборка, любимая, избранное, список желаний
    const mine = await call('POST', `/api/games/${GAME}/meta`, { ...as(vera), json: { rating: 2, status: 'playing', favorite: true, notes: 'vera-note', lists: ['Vera list'], lastPlayed: 1800000000000 } });
    assert.strictEqual(mine.status, 200);
    assert.deepStrictEqual((await call('POST', `/api/games/${GAME}/meta`, { ...as(vera), json: { status: 'bogus' } })).status, 400);
    assert.deepStrictEqual((await call('POST', '/api/games/lists/change', { ...as(vera), json: { from: 'Vera list', to: 'Vera shelf' } })).data, { changed: 1 });
    assert.deepStrictEqual((await call('POST', '/api/games/lists/change', { ...as(vera), json: { from: 'Owner list', to: 'Stolen' } })).data, { changed: 0 }, 'подборку владельца человек не переименует');
    assert.strictEqual((await call('PUT', '/api/favorites', { ...as(vera), json: { game: GAME, file: FILE, kind: 'cg' } })).status, 200);
    assert.strictEqual((await call('POST', '/api/wishlist', { ...as(vera), json: WISH('vera-wish') })).status, 200);
    const seen = (await call('GET', '/api/games', as(vera))).data.find((g) => g.id === GAME);
    assert.deepStrictEqual([seen.rating, seen.status, seen.favorite, seen.notes, seen.lists, seen.lastPlayed, seen.playtime], [2, 'playing', true, 'vera-note', ['Vera shelf'], 1800000000000, 0]);
    assert.deepStrictEqual((await call('GET', '/api/wishlist', as(vera))).data.items.map((x) => x.key), [WISH_KEY('vera-wish')]);
    assert.strictEqual((await call('GET', '/api/favorites', as(vera))).data.length, 1);

    // В ту сторону: строка владельца, его таблицы и настройки не изменились ни на байт, ответ владельца тот же
    assert.strictEqual(await snapshot(), before, 'записи человека владельца не тронули');
    assert.ok((await ownerList()).equals(listBefore), 'список владельца с чужими строками и без них одинаков');
    assert.deepStrictEqual((await call('GET', '/api/wishlist')).data.items.map((x) => x.key), [WISH_KEY('owner-wish')]);
    assert.strictEqual(JSON.stringify((await call('GET', '/api/favorites')).data.map((f) => f.file)), JSON.stringify([FILE]));

    // И в обратную: владелец меняет своё — человек не замечает
    const veraListBefore = (await call('GET', '/api/games', as(vera))).raw;
    await call('POST', `/api/games/${GAME}/meta`, { json: { rating: 1, status: 'dropped', notes: 'changed by owner', lists: ['Other'], favorite: false } });
    await call('POST', '/api/games/lists/change', { json: { from: 'Other', to: 'Renamed' } });
    await call('DELETE', `/api/favorites?game=${GAME}&f=${encodeURIComponent(FILE)}`);
    await call('DELETE', `/api/wishlist?key=${WISH_KEY('owner-wish')}`);
    assert.ok((await call('GET', '/api/games', as(vera))).raw.equals(veraListBefore), 'ответ человека не изменился');
    assert.strictEqual((await call('GET', '/api/favorites', as(vera))).data.length, 1);
    assert.deepStrictEqual((await call('GET', '/api/wishlist', as(vera))).data.items.map((x) => x.key), [WISH_KEY('vera-wish')]);
    const removed = await call('DELETE', `/api/wishlist?key=${WISH_KEY('vera-wish')}`, as(vera));
    assert.deepStrictEqual(removed.data, { removed: true });
    assert.strictEqual((await call('DELETE', `/api/favorites?game=${GAME}&f=${encodeURIComponent(FILE)}`, as(vera))).status, 200);
    assert.strictEqual((await db.get('SELECT COUNT(*) AS n FROM user_gallery_favorites')).n, 0);
    assert.strictEqual((await db.get('SELECT rating FROM games WHERE id = ?', [GAME])).rating, 1);
});
test('личное: подбор человеку — его игры и пустые настройки, скрытые теги владельца не прячут ему картинки', async (t) => {
    const vera = await personalSetup(t);
    const db = dbService.get();
    await db.run("UPDATE games SET rating = 5, status = 'done', playtime = 7200, lastPlayed = ? WHERE id = ?", [Date.now(), GAME]);
    await db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('favorite_tags', ?), ('hidden_tags', ?)", [JSON.stringify(['pixel art']), JSON.stringify(['horror'])]);
    const ownerLib = (await call('GET', '/api/recommend/library')).data;
    const userLib = (await call('GET', '/api/recommend/library', withCookie(vera))).data;
    assert.strictEqual(ownerLib.cold, false, 'у владельца игра сыграна');
    assert.deepStrictEqual(userLib.resume, [], 'человек эту игру не играл');
    assert.strictEqual(userLib.cold, true);
    const tags = await call('GET', `/api/gallery/${GAME}/tags`, withCookie(vera));
    assert.deepStrictEqual(tags.data.hidden, []);
    assert.deepStrictEqual((await call('GET', `/api/gallery/${GAME}/tags`)).data.hidden, ['horror']);
    assert.strictEqual((await call('GET', '/api/pictures/hidden', withCookie(vera))).data.reason, 'owner-only');
});
test('не показывать: у человека свой список и способ (/api/hide-tags), владельцу он ничего не прячет; подсказки — из тегов библиотеки', async (t) => {
    const vera = await personalSetup(t);
    const db = dbService.get();
    const tagsBefore = (await db.get('SELECT tags FROM games WHERE id = ?', [GAME])).tags;
    t.after(async () => {
        await db.run('UPDATE games SET tags = ? WHERE id = ?', [tagsBefore, GAME]);
        await db.run('DELETE FROM user_hidden');
        await db.run("DELETE FROM settings WHERE key IN ('hidden_tags', 'hidden_mode')");
        await redisClient.del('api:games:list');
    });
    await db.run('UPDATE games SET tags = ? WHERE id = ?', [JSON.stringify(['Ghost', 'Maid', '2DCG']), GAME]);
    assert.deepStrictEqual((await call('GET', '/api/hide-tags', withCookie(vera))).data, { tags: [], mode: 'hide', of: {} });
    // Запись — как человек её набрал; в таблице «of» — все имена темы: по ней окно сверяет теги игр и карточек
    const mine = await call('POST', '/api/hide-tags', { ...withCookie(vera), json: { add: ['Ghost', 'test-blocked', '1girl', 7], mode: 'blur' } });
    assert.deepStrictEqual([mine.status, mine.data.tags, mine.data.mode], [200, ['ghost'], 'blur'], 'служебные теги и закрытые темы не записываем');
    assert.strictEqual(mine.data.of.ghost, 'ghost');
    assert.deepStrictEqual((await call('GET', '/api/hide-tags')).data.tags, [], 'список человека — не список владельца');
    assert.strictEqual((await call('POST', '/api/hide-tags', { ...withCookie(vera), json: { mode: 'странный' } })).status, 400);
    assert.strictEqual((await call('GET', '/api/hide-tags', { auth: false })).status, 401);
    // Подсказки: теги её игр без формата
    const suggest = (await call('GET', '/api/hide-tags/suggest', withCookie(vera))).data.tags;
    assert.ok(suggest.some((x) => x.tag === 'ghost') && suggest.some((x) => x.tag === 'maid') && !suggest.some((x) => x.tag === '2dcg'));
    // Список владельца: прежний адрес галереи и новый — одно и то же
    assert.deepStrictEqual((await call('POST', '/api/hide-tags', { json: { add: ['Maid'] } })).data.tags, ['maid']);
    assert.deepStrictEqual((await call('GET', '/api/pictures/hidden')).data, { tags: ['maid'] });
    assert.deepStrictEqual((await call('GET', `/api/gallery/${GAME}/tags`)).data.hidden, ['maid']);
    assert.deepStrictEqual((await call('GET', `/api/gallery/${GAME}/tags`, withCookie(vera))).data.hidden, ['ghost']);
    assert.deepStrictEqual((await call('POST', '/api/hide-tags', { json: { remove: ['maid'] } })).data.tags, []);
    // Слово из списка владельца человек вправе вписать в свой список: запись не отбрасывается молча (и список владельца не выдаётся перебором)
    const bans = require('./src/utils/blockedTags.js');
    const { setSavedSecret } = require('./src/utils/secrets.js');
    t.after(() => { setSavedSecret('blocked', ''); bans.ownerRefresh(); });
    setSavedSecret('blocked', 'glasses');
    bans.ownerRefresh();
    assert.deepStrictEqual((await call('POST', '/api/hide-tags', { ...withCookie(vera), json: { add: ['glasses'] } })).data.tags, ['ghost', 'glasses']);
});
test('очередь разбора (/api/pictures/queue): только владелец; «убирать» — значок вместо кадра, «размывать» — veil, скрытая игра — без имени, у кадра в работе — имя его игры', async (t) => {
    const vera = await personalSetup(t);
    const gallery = require('./src/services/gallery.js');
    const db = dbService.get();
    const tagsBefore = (await db.get('SELECT tags FROM games WHERE id = ?', [GAME])).tags;
    const view = {
        left: 40, total: 100, rate: 20, eta: 2, game: GAME,
        games: [{ id: GAME, now: true, total: 50, done: 10 }, { id: 'Other_Game', now: false, total: 30, done: 0, frames: [{ game: 'Other_Game', file: 'w1.png', thumb: false }] }],
        gamesCount: 2, finished: [{ id: 'Other_Game', total: 4 }], finishedCount: 1,
        work: [{ game: GAME, file: 'w.png', thumb: true, kinds: ['tags'], where: 'server' }, { game: 'Other_Game', file: 'o.png', thumb: false, kinds: ['faces'], where: 'h1' }],
        workTotal: 2, workNow: 1, by: { server: 1, h1: 1 }, faces: true,
        recent: [{ game: GAME, file: 'r.png', thumb: true, by: 'server' }, { game: 'Other_Game', file: 'r2.png', thumb: true, by: 'h1' }],
        next: [{ game: GAME, file: 'n.png', thumb: false }], helpers: [{ id: 'h1', name: 'Игровой ПК', open: 0 }],
    };
    const real = gallery.pictureQueueView;
    const realFiles = gallery.filesWithTags;
    let off = false;
    gallery.pictureQueueView = async () => (off ? null : view);
    gallery.filesWithTags = async (id) => (id === GAME ? new Map([['r.png', 'ghost']]) : new Map());
    t.after(async () => {
        gallery.pictureQueueView = real;
        gallery.filesWithTags = realFiles;
        await db.run('UPDATE games SET tags = ? WHERE id = ?', [tagsBefore, GAME]);
        await db.run('DELETE FROM user_hidden');
        await db.run("DELETE FROM settings WHERE key IN ('hidden_tags', 'hidden_mode')");
        await redisClient.del('api:games:list');
    });
    // Человеку с ограниченным списком и вообще любому, кроме владельца, — 403; без входа — 401
    assert.deepStrictEqual((await call('GET', '/api/pictures/queue', withCookie(vera))).data.reason, 'owner-only');
    assert.strictEqual((await call('GET', '/api/pictures/queue', { auth: false })).status, 401);
    // Разбор не идёт
    off = true;
    assert.deepStrictEqual((await call('GET', '/api/pictures/queue')).data, { running: false });
    off = false;
    // Ничего не скрыто: кадры как есть, имена игр — из базы, имя помощника — из его строки или из ответа службы
    const plain = (await call('GET', '/api/pictures/queue')).data;
    assert.strictEqual(plain.running, true);
    assert.deepStrictEqual([plain.left, plain.total, plain.eta, plain.gamesCount, plain.workTotal, plain.workNow, plain.finishedCount, plain.faces], [40, 100, 2, 2, 2, 1, 1, true]);
    // Кадр в работе подписан своей игрой: под лентой и в группах окна бывают кадры не текущей игры
    assert.deepStrictEqual(plain.work.map((f) => f.name), [(await db.get('SELECT title FROM games WHERE id = ?', [GAME])).title, 'Other_Game']);
    assert.strictEqual(plain.games[0].name, (await db.get('SELECT title FROM games WHERE id = ?', [GAME])).title);
    assert.strictEqual(plain.games[1].name, 'Other_Game', 'игры нет в базе — имя по id');
    assert.deepStrictEqual(plain.recent.map((f) => f.veil), [undefined, undefined]);
    assert.deepStrictEqual(plain.helpers, [{ id: 'h1', name: 'Игровой ПК', open: 0 }]);
    // Тег кадра: у r.png разметчик видит «ghost». «Убирать»: вместо кадра значок, счёт тот же, имени файла в ответе нет
    assert.strictEqual((await call('POST', '/api/hide-tags', { json: { add: ['Ghost'], mode: 'hide' } })).status, 200);
    const gone = (await call('GET', '/api/pictures/queue')).data;
    assert.deepStrictEqual(gone.recent[0], { thumb: false, by: 'server', veil: 'gone' });
    assert.strictEqual(gone.recent.length, 2, 'кадр не выбрасывается: числа сходятся');
    assert.deepStrictEqual(gone.recent[1], plain.recent[1]);
    assert.deepStrictEqual(gone.work, plain.work);
    // «Размывать»: кадр на месте, с пометкой
    assert.strictEqual((await call('POST', '/api/hide-tags', { json: { mode: 'blur' } })).status, 200);
    const blur = (await call('GET', '/api/pictures/queue')).data;
    assert.deepStrictEqual(blur.recent[0], { game: GAME, file: 'r.png', thumb: true, by: 'server', veil: 'blur' });
    // Игра скрыта по своим тегам: строкой без имени, все её кадры закрыты
    await db.run('UPDATE games SET tags = ? WHERE id = ?', [JSON.stringify(['Ghost', '2DCG']), GAME]);
    const hiddenGame = (await call('GET', '/api/pictures/queue')).data;
    assert.deepStrictEqual(hiddenGame.games[0], { now: true, total: 50, done: 10, hidden: true, id: GAME });
    assert.ok(hiddenGame.work[0].veil === 'blur' && hiddenGame.next.every((f) => f.veil === 'blur'));
    assert.deepStrictEqual(hiddenGame.work.map((f) => [f.hidden, f.name]), [[true, undefined], [undefined, 'Other_Game']], 'кадр скрытой игры — без имени');
    assert.strictEqual(hiddenGame.games[1].name, 'Other_Game', 'другая игра не скрыта');
    await call('POST', '/api/hide-tags', { json: { mode: 'hide' } });
    const hiddenGone = (await call('GET', '/api/pictures/queue')).data;
    assert.deepStrictEqual(hiddenGone.games[0], { now: true, total: 50, done: 10, hidden: true }, 'в «убирать» у скрытой игры нет ни имени, ни id');
    assert.deepStrictEqual(hiddenGone.work, [{ thumb: false, kinds: ['tags'], where: 'server', veil: 'gone', hidden: true }, { ...plain.work[1] }]);
    assert.ok(!JSON.stringify(hiddenGone).includes('w.png') && !JSON.stringify(hiddenGone).includes('n.png'), 'имён файлов скрытой игры в ответе нет');
});
test('личное: сокет человека не слышит события владельца; список изменился — слышат все, запись человека — только его устройства', async (t) => {
    const vera = await personalSetup(t);
    const WebSocket = require('ws');
    const sockets = ioServer.listen(0, '127.0.0.1');
    await new Promise((r) => sockets.once('listening', r));
    const heard = new Map();
    t.after(() => { for (const s of io.sockets.sockets.values()) s.disconnect(true); sockets.close(); });
    const connect = async (name, token) => {
        const ws = new WebSocket(`ws://127.0.0.1:${sockets.address().port}/socket.io/?EIO=4&transport=websocket`, { headers: { cookie: `${COOKIE}=${token}` } });
        const events = [];
        heard.set(name, events);
        await new Promise((resolve, reject) => {
            ws.on('error', reject);
            ws.on('message', (d) => {
                const text = d.toString();
                if (text.startsWith('0{')) ws.send('40');
                else if (text.startsWith('40')) resolve();
                else if (text === '2') ws.send('3');
                else if (text.startsWith('42')) events.push(JSON.parse(text.slice(2))[0]);
            });
        });
        return ws;
    };
    await connect('owner', cookie);
    await connect('vera', vera);
    const settle = () => new Promise((r) => setTimeout(r, 300));
    const mark = () => { for (const events of heard.values()) events.length = 0; };
    // Сдача фоновой работы соседних тестов (их «список изменился» слышат все) приходит когда угодно, на быстрой машине CI — позже.
    // Ждём, пока секунду никто ничего не слышал, и только потом начинаем счёт
    const quiet = async () => {
        const total = () => [...heard.values()].reduce((n, events) => n + events.length, 0);
        for (let calm = 0, tries = 0; calm < 5 && tries < 50; tries++) {
            const before = total();
            await new Promise((r) => setTimeout(r, 200));
            calm = total() === before ? calm + 1 : 0;
        }
        mark();
    };

    // Событие службы владельца (как «идёт проверка») — по комнате owner. Сначала дать затихнуть
    // фоновой работе соседних тестов: её «список изменился» слышат все
    await quiet();
    const { getIo } = require('./src/utils/cache.js');
    getIo().emit('fullcheck', { x: 1 });
    getIo().emit('scrape-progress', { left: 3 });
    await settle();
    // «Список изменился» от фоновой работы соседних тестов слышат все и в любой миг, даже после тихой секунды; здесь проверяем службы
    const besides = (name) => heard.get(name).filter((event) => event !== 'library-changed');
    assert.deepStrictEqual([besides('owner'), besides('vera')], [['fullcheck', 'scrape-progress'], []], 'службы шлют владельцу');

    // Запись владельца: список игр изменился — всем; список желаний — только ему
    await quiet();
    await call('POST', `/api/games/${GAME}/meta`, { json: { notes: 'n' } });
    await call('POST', '/api/wishlist', { json: WISH('owner-wish-2') });
    await settle();
    // Кто что слышал, а не сколько раз: «список изменился» одной записи могут дополнить соседние
    const kinds = (name) => [...new Set(heard.get(name))].sort();
    assert.deepStrictEqual([kinds('owner'), kinds('vera')], [['library-changed', 'wishlist-changed'], ['library-changed']]);

    // Запись человека: его устройствам, владельцу — тишина, общий кэш не сброшен
    await quiet();
    await redisClient.set('api:games:list', JSON.stringify([]), { EX: 300 });
    await call('POST', `/api/games/${GAME}/meta`, { ...withCookie(vera), json: { notes: 'v' } });
    await call('POST', '/api/wishlist', { ...withCookie(vera), json: WISH('vera-wish-2') });
    await settle();
    // Чужое общее «список изменился» слышат оба поровну, поэтому у человека его ровно на одно больше: это его собственное.
    // Ушла бы его запись всем — было бы поровну
    const lists = (name) => heard.get(name).length - besides(name).length;
    assert.deepStrictEqual([besides('vera'), besides('owner')], [['wishlist-changed'], []]);
    assert.strictEqual(lists('vera'), lists('owner') + 1, 'запись человека — только его устройствам');
    // Общее событие соседа сбрасывает и кэш: тогда сверять его нечем
    if (!lists('owner')) assert.strictEqual(await redisClient.get('api:games:list'), '[]', 'запись человека кэш владельца не сбросила');
});
// ============================================================================
// Личные сейвы: у каждого человека свои сейвы, моменты и «путь» (_saves/.people/<id>), владелец остаётся в _saves
// ============================================================================
const SAVE_GAME = 'Shared_Slot_Game';
const slotValue = (seconds, gold) => JSON.stringify({ system: { _framesOnSave: seconds * 60 }, party: { _gold: gold }, map: { _mapId: 0 }, actors: { _data: [] } });
const JPG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')}`;
// Двое людей, игра с строкой в games и сервер игр с теми же хранилищами, что собирает server.js
async function savesSetup(t) {
    const veraCookie = await personalSetup(t);
    await addUser('Boris', 'boris-pass-1');
    const borisCookie = cookieFrom(await loginAs('Boris', 'boris-pass-1')).value;
    const db = dbService.get();
    const veraId = (await db.get("SELECT id FROM users WHERE name = 'Vera'")).id;
    const borisId = (await db.get("SELECT id FROM users WHERE name = 'Boris'")).id;
    const savesRoot = path.join(root, '_saves');
    const wipe = () => {
        for (const base of ['', '.marks', '.journal', '.history', '.shots']) fs.rmSync(path.join(savesRoot, base, SAVE_GAME), { recursive: true, force: true });
        fs.rmSync(path.join(savesRoot, '.people'), { recursive: true, force: true });
    };
    wipe();
    fs.mkdirSync(path.join(root, SAVE_GAME, 'www', 'data'), { recursive: true });
    fs.writeFileSync(path.join(root, SAVE_GAME, 'www', 'index.html'), '<html><body></body></html>');
    fs.writeFileSync(path.join(root, SAVE_GAME, 'www', 'data', 'System.json'), '{}');
    await db.run("INSERT OR REPLACE INTO games (id, title, addedAt, ready, scraped) VALUES (?, 'Shared Slot', 1, 1, 1)", [SAVE_GAME]);

    const { createGameApp, gameKey, revOf } = require('./src/routes/play.js');
    const sessions = require('./src/utils/sessions.js');
    const personStores = require('./src/utils/personStores.js');
    const { gameHooks } = require('./src/utils/saveprogress.js');
    const gameServer = createGameApp({
        secret: () => dbService.getSessionToken(), sessions: { find: sessions.findById, legacyOpen: () => dbService.legacyOpen() },
        store: personStores.owner.saves, marks: personStores.owner.marks, journal: personStores.owner.journal,
        storesFor: (userId) => personStores.storesFor({ id: userId }), publicDir: path.join(__dirname, 'public'),
        mayOpen: (userId, id) => require('./src/services/gameAccess.js').may({ id: userId }, id),
        hints: require('./src/services/gameHints.js'), notes: require('./src/services/mapNotes.js'),
        ...gameHooks,
    }).listen(0, '127.0.0.1');
    await new Promise((r) => gameServer.once('listening', r));
    t.after(async () => {
        gameServer.close();
        wipe();
        fs.rmSync(path.join(root, SAVE_GAME), { recursive: true, force: true });
        await db.run('DELETE FROM games WHERE id = ?', [SAVE_GAME]);
        dbService.legacyUntil = 0;
    });
    // Окно старой куки закрыто: сразу после первого человека оно и так закрывается (routes/users.js)
    dbService.legacyUntil = 0;
    const send = (method, url, body) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: gameServer.address().port, path: url, method, headers: body ? { 'content-type': 'application/json' } : {} }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
        });
        req.on('error', reject);
        req.end(body && JSON.stringify(body));
    });
    const keyOf = async (headers) => (await call('POST', `/api/play/${SAVE_GAME}`, headers)).data.session;
    const keys = { owner: await keyOf({}), vera: await keyOf(withCookie(veraCookie)), boris: await keyOf(withCookie(borisCookie)) };
    const as = { owner: {}, vera: withCookie(veraCookie), boris: withCookie(borisCookie) };
    const until = async (fn) => { for (let i = 0; i < 60; i++) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };
    return { db, veraId, borisId, savesRoot, send, keys, as, until, gameKey, revOf, personStores };
}
test('личные сейвы: двое играют в одну игру и один слот — каждый видит и пишет только своё, владелец остаётся в своих путях', async (t) => {
    const { db, veraId, borisId, savesRoot, send, keys, as, until, gameKey, revOf, personStores } = await savesSetup(t);
    const slot = encodeURIComponent('RPG File1');
    const write = (who, value, at = 1000) => send('POST', `/saves/${keys[who]}/${SAVE_GAME}/${slot}`, { value, updatedAt: at });
    const mark = (who, label, playtime) => send('POST', `/marks/${keys[who]}/${SAVE_GAME}`, { label, map: 'Map', value: `{"by":"${label}"}`, thumb: JPG, playtime });
    const scene = (who, label) => send('POST', `/journal/${keys[who]}/${SAVE_GAME}`, { kind: 'scene', label, key: `scene-${label}` });

    // Ключ сессии у каждого свой; хранилище владельца — одно на процесс и в тех же путях, что всегда
    assert.strictEqual(new Set(Object.values(keys)).size, 3);
    assert.strictEqual(personStores.storesFor(null), personStores.owner);
    assert.strictEqual(personStores.storesFor({ id: 'owner', isOwner: true }), personStores.owner);
    assert.strictEqual(personStores.owner.root, savesRoot);
    assert.strictEqual(require('./src/routes/saves.js').store, personStores.owner.saves);
    assert.strictEqual(require('./src/routes/marks.js').store, personStores.owner.marks);
    assert.strictEqual(require('./src/routes/journal.js').store, personStores.owner.journal);
    assert.throws(() => personStores.storesFor({ id: '../owner' }), /Некорректный/);
    assert.throws(() => personStores.storesFor({ id: 'u' + '0'.repeat(15) + '/' }), /Некорректный/);

    // Все трое пишут в один и тот же слот
    const ownerGames = await db.get('SELECT * FROM games WHERE id = ?', [SAVE_GAME]);
    assert.strictEqual((await write('owner', slotValue(600, 1))).status, 200);
    assert.strictEqual((await write('vera', slotValue(1200, 2))).status, 200);
    assert.strictEqual((await write('boris', slotValue(1800, 3))).status, 200);
    assert.strictEqual((await mark('vera', 'Vera spot', 4000)).status, 200);
    assert.strictEqual((await mark('boris', 'Boris spot', 5000)).status, 200);
    assert.strictEqual((await mark('owner', 'Owner spot', 0)).status, 200);
    for (const who of ['vera', 'boris', 'owner']) assert.strictEqual((await scene(who, `${who} scene`)).status, 200);

    // Сейв, момент и запись «Пути» каждого — только его
    for (const who of ['owner', 'vera', 'boris']) {
        const saves = (await call('GET', `/api/saves/${SAVE_GAME}`, as[who])).data;
        assert.deepStrictEqual(Object.values(saves).map((s) => JSON.parse(s.value).party._gold), [{ owner: 1, vera: 2, boris: 3 }[who]], `сейвы: ${who}`);
        const marks = (await call('GET', `/api/marks/${SAVE_GAME}`, as[who])).data;
        assert.deepStrictEqual(marks.map((m) => m.label), [`${who[0].toUpperCase()}${who.slice(1)} spot`], `моменты: ${who}`);
        const trail = (await call('GET', `/api/journal/${SAVE_GAME}`, as[who])).data;
        assert.deepStrictEqual(trail.map((e) => e.label), [`${who} scene`], `путь: ${who}`);
        // То же через сервер игр, по его ключу
        const viaGame = JSON.parse((await send('GET', `/saves/${keys[who]}/${SAVE_GAME}`)).body);
        assert.deepStrictEqual(Object.values(viaGame).map((s) => JSON.parse(s.value).party._gold), [{ owner: 1, vera: 2, boris: 3 }[who]]);
    }

    // Новый сейв Веры того же слота уходит в историю её слота, а не затирает сейвы других
    assert.strictEqual((await write('vera', slotValue(2400, 22), 2000)).status, 200);
    assert.deepStrictEqual(Object.values((await call('GET', `/api/saves/${SAVE_GAME}`, as.vera)).data).map((s) => JSON.parse(s.value).party._gold), [22]);
    const history = (await call('GET', `/api/saves/history/${SAVE_GAME}`, as.vera)).data.slots[0];
    assert.deepStrictEqual([JSON.parse(await fs.promises.readFile(personStores.storesFor({ id: veraId }).saves.slotFile(SAVE_GAME, 'RPG File1'), 'utf8')).party._gold, history.versions.length], [22, 1]);
    assert.deepStrictEqual((await call('GET', `/api/saves/history/${SAVE_GAME}`, as.owner)).data.slots[0].versions, [], 'у владельца версий не прибавилось');
    assert.deepStrictEqual(Object.values((await call('GET', `/api/saves/${SAVE_GAME}`, as.boris)).data).map((s) => JSON.parse(s.value).party._gold), [3]);

    // Пути на диске: владелец — как всегда, остальные — зеркало в .people/<id>
    const ownerFile = path.join(savesRoot, SAVE_GAME, 'RPG%20File1.json');
    assert.strictEqual(JSON.parse(fs.readFileSync(ownerFile, 'utf8')).party._gold, 1);
    assert.deepStrictEqual(fs.readdirSync(path.join(savesRoot, SAVE_GAME)), ['RPG%20File1.json'], 'у владельца в папке игры только его слот');
    assert.deepStrictEqual(fs.readdirSync(path.join(savesRoot, '.marks', SAVE_GAME)).filter((n) => n.endsWith('.json') && !n.startsWith('_')).length, 1);
    assert.ok(fs.existsSync(path.join(savesRoot, '.journal', SAVE_GAME, 'log.json')));
    assert.deepStrictEqual(fs.readdirSync(path.join(savesRoot, '.people')).sort(), [veraId, borisId].sort());
    for (const id of [veraId, borisId]) {
        assert.ok(fs.existsSync(path.join(savesRoot, '.people', id, SAVE_GAME, 'RPG%20File1.json')));
        assert.ok(fs.existsSync(path.join(savesRoot, '.people', id, '.journal', SAVE_GAME, 'log.json')));
        assert.strictEqual(fs.readdirSync(path.join(savesRoot, '.people', id, '.marks', SAVE_GAME)).filter((n) => n.endsWith('.json') && !n.startsWith('_')).length, 1);
    }

    // Время игры и прогресс человека — в его user_games; строка владельца в games не получает от людей ничего
    assert.ok(await until(async () => (await db.get('SELECT playtime FROM games WHERE id = ?', [SAVE_GAME])).playtime === 600), 'время владельца записалось в games');
    const mine = async (id) => db.get('SELECT playtime, progress FROM user_games WHERE user_id = ? AND game_id = ?', [id, SAVE_GAME]);
    assert.ok(await until(async () => (await mine(veraId))?.playtime === 4000 && (await mine(borisId))?.playtime === 5000), 'момент человека поднял его время');
    assert.deepStrictEqual([JSON.parse((await mine(veraId)).progress).playtime, JSON.parse((await mine(borisId)).progress).gold], [2400, 3], 'прогресс — по его сейву');
    const afterOwner = await db.get('SELECT playtime, progress FROM games WHERE id = ?', [SAVE_GAME]);
    assert.strictEqual(afterOwner.playtime, 600);
    assert.strictEqual(JSON.parse(afterOwner.progress).gold, 1, 'прогресс владельца — по его сейву');
    void ownerGames;
    // Людям список показывает их собственные
    assert.deepStrictEqual((await call('GET', '/api/games', as.vera)).data.filter((g) => g.id === SAVE_GAME).map((g) => [g.playtime, g.progress.gold]), [[4000, 22]]);

    // Страница игры: человеку сервер называет его в window.__RPG (хранилище браузера у людей одного браузера общее), владельцу — нет
    const fileKey = gameKey(dbService.getSessionToken(), SAVE_GAME, await revOf(SAVE_GAME));
    const page = (who) => send('GET', `/g/${fileKey}/${SAVE_GAME}/www/index.html?s=${keys[who]}`);
    assert.match((await page('vera')).body, new RegExp(`"who":"${veraId}"`));
    assert.ok(!(await page('owner')).body.includes('"who"'), 'владельцу страница та же, что всегда');

    // Очередь сцен: человеку игры не в порядке «играл владелец» — это выдало бы, во что тот играл
    const ls = require('./src/services/libraryScenes.js');
    const oldQueue = ls.queue;
    try {
        let ids = null;
        ls.queue = async (list) => { ids = list; return { queue: [], more: false }; };
        await db.run('UPDATE games SET lastPlayed = 0');
        await db.run('UPDATE games SET lastPlayed = 999999 WHERE id = ?', [SAVE_GAME]);
        await call('GET', '/api/scenes?queue=order');
        assert.strictEqual(ids[0], SAVE_GAME, 'владельцу — недавние первыми');
        await call('GET', '/api/scenes?queue=order', as.vera);
        const added = (await db.all('SELECT id FROM games WHERE shelved_at = 0 ORDER BY addedAt DESC')).map((g) => g.id);
        assert.deepStrictEqual(ids, added, 'человеку — по дате добавления');
    } finally { ls.queue = oldQueue; }
});
test('личные сейвы: человек не дотянется до сейвов владельца и других ни ключом, ни путём, ни «..»', async (t) => {
    const { veraId, borisId, savesRoot, send, keys, as, gameKey, revOf, db } = await savesSetup(t);
    const slot = encodeURIComponent('RPG File1');
    await send('POST', `/saves/${keys.owner}/${SAVE_GAME}/${slot}`, { value: 'OWNER-SECRET-SAVE', updatedAt: 1 });
    await send('POST', `/saves/${keys.boris}/${SAVE_GAME}/${slot}`, { value: 'BORIS-SECRET-SAVE', updatedAt: 1 });
    await send('POST', `/marks/${keys.boris}/${SAVE_GAME}`, { label: 'BORIS-SECRET-MARK', map: 'M', value: '{}', thumb: JPG });
    // Картинка внутри чужой папки: через адрес картинок библиотеки её тоже не отдать
    fs.mkdirSync(path.join(savesRoot, '.people', borisId, SAVE_GAME), { recursive: true });
    fs.writeFileSync(path.join(savesRoot, '.people', borisId, SAVE_GAME, 'shot.png'), PNG);
    fs.mkdirSync(path.join(savesRoot, SAVE_GAME), { recursive: true });
    fs.writeFileSync(path.join(savesRoot, SAVE_GAME, 'shot.png'), PNG);
    const secrets = /OWNER-SECRET|BORIS-SECRET/;

    // Через API библиотеки: имя игры с точкой или «..» отбивается до работы с диском, остальное читает папку самого человека
    const veraRoot = (rest) => path.join(savesRoot, '.people', veraId, rest);
    for (const url of [
        '/api/saves/.people', '/api/saves/..', `/api/saves/%2e%2e%2f.people%2f${borisId}`, `/api/saves/history/.people`, '/api/saves/history/..',
        `/api/saves/export/%2e%2e%2f.people%2f${borisId}`, `/api/saves/shot/..%2f.people?key=x`, '/api/marks/.people', `/api/marks/..%2f.people%2f${borisId}`,
        '/api/journal/.people', `/api/journal/..%2f.people%2f${borisId}%2f${SAVE_GAME}`,
    ]) {
        const res = await call('GET', url, as.vera);
        assert.ok([400, 403, 404].includes(res.status), `${url}: ${res.status}`);
        assert.ok(!secrets.test(res.raw.toString()), url);
    }
    // Игра с id, похожим на id человека, — просто игра: читается папка Веры, не Бориса
    const odd = await call('GET', `/api/saves/${borisId}`, as.vera);
    assert.deepStrictEqual([odd.status, odd.data], [200, {}]);
    assert.ok(!fs.existsSync(veraRoot(borisId)), 'чтение ничего не создало');

    // Сервер игр: ключ сессии — на одну игру и один вход; ключ файлов (его знает и человек: он в адресе игры) без окна не пишет
    const other = encodeURIComponent('Other_Game');
    assert.strictEqual((await send('GET', `/saves/${keys.vera}/${other}`)).status, 403, 'ключ сессии чужой игры');
    for (const game of ['..', '%2e%2e', '.people', `%2e%2e%2f.people%2f${borisId}`, '.marks']) {
        assert.strictEqual((await send('GET', `/saves/${keys.vera}/${game}`)).status, 403, `игра «${game}»`);
        assert.strictEqual((await send('POST', `/saves/${keys.vera}/${game}/${slot}`, { value: 'x', updatedAt: 1 })).status, 403);
        assert.strictEqual((await send('GET', `/marks/${keys.vera}/${game}`)).status, 403);
        assert.strictEqual((await send('POST', `/journal/${keys.vera}/${game}`, { kind: 'scene', label: 'x' })).status, 403);
    }
    const fileKey = gameKey(dbService.getSessionToken(), SAVE_GAME, await revOf(SAVE_GAME));
    for (const url of [`/saves/${fileKey}/${SAVE_GAME}`, `/marks/${fileKey}/${SAVE_GAME}`]) {
        assert.strictEqual((await send('GET', url)).status, 403, `ключ файлов не пишет и не читает: ${url}`);
    }
    assert.strictEqual((await send('POST', `/journal/${fileKey}/${SAVE_GAME}`, { kind: 'scene', label: 'x' })).status, 403);
    assert.strictEqual((await send('GET', `/saves/${'0'.repeat(48)}/${SAVE_GAME}`)).status, 403, 'выдуманный ключ сессии');
    // Слот с «..» в имени сводится к имени файла и ложится в папку самого человека
    assert.strictEqual((await send('POST', `/saves/${keys.vera}/${SAVE_GAME}/${encodeURIComponent('../../' + borisId)}`, { value: 'VERA-WROTE', updatedAt: 1 })).status, 200);
    assert.ok(fs.existsSync(path.join(savesRoot, '.people', veraId, SAVE_GAME, `${borisId}.json`)));
    assert.deepStrictEqual(fs.readdirSync(path.join(savesRoot, '.people', borisId, SAVE_GAME)).sort(), ['RPG%20File1.json', 'shot.png'].sort());
    // Файлы игры по ключу файлов: путь только внутри папки игры
    for (const rest of [`../_saves/${SAVE_GAME}/RPG%20File1.json`, `..%2f_saves%2f.people%2f${borisId}%2f${SAVE_GAME}%2fRPG%2520File1.json`, `www/..%2f..%2flibrary.db`]) {
        assert.ok([400, 403, 404].includes((await send('GET', `/g/${fileKey}/${SAVE_GAME}/${rest}`)).status), rest);
    }

    // Адрес картинок библиотеки: «..» выводил бы в _saves — владельцу и людям закрыто одинаково
    for (const who of ['vera', 'owner']) {
        for (const rest of [`/${SAVE_GAME}/../_saves/.people/${borisId}/${SAVE_GAME}/shot.png`, `/x/../_saves/${SAVE_GAME}/shot.png`, `/${SAVE_GAME}/%2e%2e/_saves/.people/${borisId}/${SAVE_GAME}/shot.png`]) {
            const res = await call('GET', rest, as[who]);
            assert.ok([400, 403, 404].includes(res.status) && !res.raw.equals(PNG), `${who} ${rest}: ${res.status}`);
        }
    }
    // Закреп перед необратимым: человек убрать его не может (409), своё хранилище у каждого; «Ещё не видели» — по его «Пути»
    const pinned = JSON.parse((await send('POST', `/marks/${keys.vera}/${SAVE_GAME}`, { kind: 'auto', why: 'choice', label: 'Выбор', value: '{"p":1}', thumb: JPG })).body).id;
    assert.strictEqual((await send('POST', `/marks/${keys.vera}/${SAVE_GAME}/${pinned}/pin`)).status, 200);
    assert.strictEqual((await call('GET', `/api/marks/${SAVE_GAME}`, as.vera)).data.find((m) => m.id === pinned).pin, true);
    assert.strictEqual((await call('DELETE', `/api/marks/${SAVE_GAME}/${pinned}`, as.vera)).status, 409);
    assert.strictEqual((await call('GET', `/api/marks/${SAVE_GAME}`, as.boris)).data.some((m) => m.id === pinned), false, 'у другого человека её нет');
    const unseen = await call('GET', `/api/journal/${SAVE_GAME}/unseen`, as.vera);
    assert.strictEqual(unseen.status, 200);
    assert.ok(unseen.data && typeof unseen.data === 'object' && !Array.isArray(unseen.data));
    void db;
});
test('личные сейвы: страница игры называет человека (window.__RPG.who), владельцу — нет; без живого входа страница не открывается', async (t) => {
    const { veraId, borisId, send, keys, gameKey, revOf } = await savesSetup(t);
    const fileKey = gameKey(dbService.getSessionToken(), SAVE_GAME, await revOf(SAVE_GAME));
    const page = async (s) => send('GET', `/g/${fileKey}/${SAVE_GAME}/www/index.html${s === undefined ? '' : `?s=${s}`}`);
    const config = (res) => JSON.parse(/window\.__RPG=(\{.*?\})<\/script>/.exec(res.body)[1]);

    const vera = await page(keys.vera);
    assert.strictEqual(vera.status, 200);
    assert.strictEqual(config(vera).who, veraId, 'человеку страница называет его id');
    assert.strictEqual(config(await page(keys.boris)).who, borisId);
    assert.ok(config(vera).saves.includes(keys.vera), 'и пишет сейвы по его ключу сессии');
    const owner = config(await page(keys.owner));
    assert.ok(!('who' in owner), 'владельцу who не вставляется: его ключи в браузере прежние');
    assert.ok(owner.saves.includes(keys.owner));
    // Окно старой куки закрыто (savesSetup), адрес файлов без ключа сессии писать не даёт: страницы нет
    assert.strictEqual((await page()).status, 403);
});
test('личные сейвы: ревизия не считает .people сиротой, восстановление не читает её как игру', async (t) => {
    const { veraId, savesRoot } = await savesSetup(t);
    const { restoreBackup } = require('./src/routes/backup.js');
    const { trash } = require('./src/routes/games.js');
    fs.mkdirSync(path.join(savesRoot, '.people', veraId, 'Friend_Only_Game'), { recursive: true });
    fs.writeFileSync(path.join(savesRoot, '.people', veraId, 'Friend_Only_Game', 'RPG%20File1.json'), 'x');
    fs.mkdirSync(path.join(savesRoot, 'Real_Orphan_Game'), { recursive: true });
    t.after(() => fs.rmSync(path.join(savesRoot, 'Real_Orphan_Game'), { recursive: true, force: true }));
    // Модели разбора картинок (_media/_models) — общие, не картинки удалённой игры; чужая папка рядом — сирота
    for (const d of ['_models', '_Gone_Game']) fs.mkdirSync(path.join(root, '_media', d), { recursive: true });
    t.after(() => { for (const d of ['_models', '_Gone_Game']) fs.rmSync(path.join(root, '_media', d), { recursive: true, force: true }); });
    const orphans = (await call('GET', '/api/games/audit')).data.orphans;
    assert.deepStrictEqual(orphans.filter((o) => o.kind === 'media' && o.id.startsWith('_')).map((o) => o.id), ['_Gone_Game']);
    const ids = orphans.map((o) => o.id);
    assert.ok(ids.includes('Real_Orphan_Game'), 'настоящая сирота на месте');
    assert.ok(!ids.some((id) => id === '.people' || id === veraId || id === 'Friend_Only_Game'), `в ревизии: ${ids}`);

    // Копия, в которой есть и сейвы владельца, и .people: игрой читается только первое
    const dir = fs.mkdtempSync(path.join(root, '_tmp_people'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const { open } = require('sqlite');
    const sqlite3 = require('sqlite3');
    const bk = await open({ filename: path.join(dir, 'library.db'), driver: sqlite3.Database });
    await bk.exec('CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE wishlist (key TEXT PRIMARY KEY)');
    await bk.close();
    for (const rel of ['Own_Game', path.join('.people', veraId, 'Friend_Only_Game')]) {
        fs.mkdirSync(path.join(dir, '_saves', rel), { recursive: true });
        fs.writeFileSync(path.join(dir, '_saves', rel, 'RPG%20File1.json'), 'save');
    }
    const imported = [];
    const res = await restoreBackup(dir, { trash, store: { importSaves: async (id, saves) => { imported.push([id, saves.length]); } }, onSave: async () => {} });
    assert.deepStrictEqual(imported, [['Own_Game', 1]]);
    assert.strictEqual(res.saves, 1);
});
// --- Копия и люди (routes/backup.js): их строки, сейвы и входы ---
const openDb = async (file, mode) => require('sqlite').open({ filename: file, driver: require('sqlite3').Database, ...(mode && { mode }) });
test('копия и люди: старая копия без людей возвращает владельца как раньше и не трогает людей', async (t) => {
    const { veraId, savesRoot, db } = await savesSetup(t);
    const { restoreBackup } = require('./src/routes/backup.js');
    const { trash } = require('./src/routes/games.js');
    await db.run("INSERT INTO user_games (user_id, game_id, rating, notes, at) VALUES (?, ?, 5, 'vera note', 1)", [veraId, SAVE_GAME]);
    const hash = (await db.get('SELECT pass_hash FROM users WHERE id = ?', [veraId])).pass_hash;
    const mine = path.join(savesRoot, '.people', veraId, SAVE_GAME);
    fs.mkdirSync(mine, { recursive: true });
    fs.writeFileSync(path.join(mine, 'RPG%20File1.json'), 'vera save');

    // Копия прежней версии: ни users, ни user_*, ни .people
    const dir = fs.mkdtempSync(path.join(root, '_tmp_oldbk'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const bk = await openDb(path.join(dir, 'library.db'));
    await bk.exec('CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE wishlist (key TEXT PRIMARY KEY)');
    await bk.run("INSERT INTO games VALUES ('Old_Copy_Game', 'Old')");
    await bk.close();
    fs.mkdirSync(path.join(dir, '_saves', 'Own_Game'), { recursive: true });
    fs.writeFileSync(path.join(dir, '_saves', 'Own_Game', 'RPG%20File1.json'), 'own save');
    const imported = [];
    t.after(() => db.run("DELETE FROM games WHERE id = 'Old_Copy_Game'"));
    const res = await restoreBackup(dir, { trash, store: { importSaves: async (id, saves) => { imported.push([id, saves.length]); } }, onSave: async () => {} });

    assert.deepStrictEqual([res.shelved, res.saves, res.peopleSaves], [['Old_Copy_Game'], 1, 0]);
    assert.deepStrictEqual(imported, [['Own_Game', 1]]);
    assert.deepStrictEqual(await db.all('SELECT id, pass_hash FROM users WHERE id = ?', [veraId]), [{ id: veraId, pass_hash: hash }]);
    assert.deepStrictEqual(await db.all('SELECT rating, notes FROM user_games WHERE user_id = ?', [veraId]), [{ rating: 5, notes: 'vera note' }]);
    assert.strictEqual(fs.readFileSync(path.join(mine, 'RPG%20File1.json'), 'utf8'), 'vera save');
});
test('копия и люди: круг — люди, их строки и сейвы возвращаются, хэши и входы в архив не попадают', { skip: !hasSevenZip() && 'нет 7zz' }, async (t) => {
    const { veraId, borisId, savesRoot, db, personStores } = await savesSetup(t);
    const { buildBackup, unpackBackup, restoreBackup } = require('./src/routes/backup.js');
    const { trash } = require('./src/routes/games.js');
    const slot = 'RPG File1';
    const file = (id) => path.join(savesRoot, '.people', id, SAVE_GAME, 'RPG%20File1.json');
    await personStores.owner.saves.write(SAVE_GAME, slot, slotValue(600, 1), 1000);
    await personStores.storesFor({ id: veraId }).saves.write(SAVE_GAME, slot, slotValue(1200, 2), 1000);
    await personStores.storesFor({ id: borisId }).saves.write(SAVE_GAME, slot, slotValue(1800, 3), 1000);
    // Вторая версия слота — в истории: ночная копия её не берёт, но и эта (скачанная) не должна тащить её людям
    await personStores.storesFor({ id: veraId }).saves.write(SAVE_GAME, slot, slotValue(1300, 4), 2000);
    fs.mkdirSync(path.join(savesRoot, '.people', veraId, '.marks', SAVE_GAME), { recursive: true });
    fs.writeFileSync(path.join(savesRoot, '.people', veraId, '.marks', SAVE_GAME, 'spot.json'), '{"by":"vera"}');
    await db.run("INSERT INTO user_games (user_id, game_id, rating, notes, at) VALUES (?, ?, 5, 'vera note', 1), (?, ?, 2, 'boris note', 1)", [veraId, SAVE_GAME, borisId, SAVE_GAME]);
    await db.run("INSERT INTO user_wishlist (user_id, key, source, ref, url, at) VALUES (?, 'x:1', 'x', '1', 'https://x.test/1', 1)", [veraId]);
    await db.run("INSERT INTO user_gallery_favorites (user_id, game_id, file, at) VALUES (?, ?, 'img/a.png', 1)", [borisId, SAVE_GAME]);
    const users = await db.all('SELECT id, name, pass_hash FROM users ORDER BY id');
    assert.ok(users.length === 2 && users.every((u) => u.pass_hash.startsWith('$2')));
    assert.ok((await db.get('SELECT COUNT(*) AS n FROM sessions')).n >= 3, 'входы есть');

    const made = fs.mkdtempSync(path.join(root, '_tmp_bk_made'));
    const opened = fs.mkdtempSync(path.join(root, '_tmp_bk_open'));
    t.after(() => { fs.rmSync(made, { recursive: true, force: true }); fs.rmSync(opened, { recursive: true, force: true }); });
    const { file: archive } = await buildBackup(made);
    const unpacked = await unpackBackup(archive, opened);

    // Что в архиве: ни хэшей, ни входов; сейвы людей на месте, история — нет
    const bytes = fs.readFileSync(path.join(unpacked, 'library.db'));
    for (const u of users) assert.strictEqual(bytes.includes(u.pass_hash), false, `хэш ${u.name} в копии`);
    const inside = await openDb(path.join(unpacked, 'library.db'), require('sqlite3').OPEN_READONLY);
    try {
        assert.strictEqual((await inside.get('SELECT COUNT(*) AS n FROM sessions')).n, 0);
        assert.deepStrictEqual(await inside.all("SELECT id, pass_hash FROM users WHERE pass_hash != ''"), []);
        assert.strictEqual((await inside.get('SELECT COUNT(*) AS n FROM users')).n, 2);
        assert.strictEqual((await inside.get('SELECT COUNT(*) AS n FROM user_games')).n, 2);
    } finally { await inside.close(); }
    assert.ok(fs.existsSync(path.join(unpacked, '_saves', '.people', veraId, SAVE_GAME, 'RPG%20File1.json')));
    assert.strictEqual(fs.existsSync(path.join(unpacked, '_saves', '.people', veraId, '.history')), false, 'история сейвов человека в копию не идёт');

    // Людей и их данных больше нет — как на новой установке
    await db.run('DELETE FROM sessions WHERE user_id != ?', ['owner']);
    await db.run('DELETE FROM users');
    for (const table of ['user_games', 'user_wishlist', 'user_gallery_favorites']) await db.run(`DELETE FROM ${table}`);
    fs.rmSync(path.join(savesRoot, '.people'), { recursive: true, force: true });

    const res = await restoreBackup(unpacked, { trash, store: personStores.owner.saves, onSave: async () => {} });
    assert.strictEqual(res.peopleSaves, 2);
    assert.deepStrictEqual(await db.all('SELECT id, name, pass_hash FROM users ORDER BY id'), users.map((u) => ({ ...u, pass_hash: '' })), 'те же id и имена, пароля нет');
    assert.deepStrictEqual(await db.all('SELECT user_id, rating, notes FROM user_games ORDER BY user_id, game_id'),
        [{ user_id: veraId, rating: 5, notes: 'vera note' }, { user_id: borisId, rating: 2, notes: 'boris note' }].sort((a, b) => a.user_id.localeCompare(b.user_id)));
    assert.strictEqual((await db.get('SELECT COUNT(*) AS n FROM user_wishlist WHERE user_id = ?', [veraId])).n, 1);
    assert.strictEqual((await db.get('SELECT COUNT(*) AS n FROM user_gallery_favorites WHERE user_id = ?', [borisId])).n, 1);
    const gold = (id) => JSON.parse(fs.readFileSync(file(id), 'utf8')).party._gold;
    assert.deepStrictEqual([gold(veraId), gold(borisId)], [4, 3], 'у каждого свой сейв, у Веры — последний');
    assert.strictEqual(fs.readFileSync(path.join(savesRoot, '.people', veraId, '.marks', SAVE_GAME, 'spot.json'), 'utf8'), '{"by":"vera"}');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(savesRoot, SAVE_GAME, 'RPG%20File1.json'), 'utf8')).party._gold, 1, 'сейв владельца остался своим');
    // Войти без пароля нельзя
    assert.strictEqual((await loginAs('Vera', '')).status === 200, false);
});
test('копия и люди: имя занято — «Имя (2)»; свой человек с тем же id не меняется; чужие id и строки без человека не проходят', async (t) => {
    const { veraId, db } = await savesSetup(t);
    const { restoreBackup } = require('./src/routes/backup.js');
    const { trash } = require('./src/routes/games.js');
    const savesRoot = path.join(root, '_saves');
    const hash = (await db.get('SELECT pass_hash FROM users WHERE id = ?', [veraId])).pass_hash;
    const admin = (await db.get("SELECT value FROM settings WHERE key = 'admin_user'")).value;
    const [a, b, c, stranger, d, e] = ['a', 'b', 'c', '9', 'd', 'e'].map((ch) => `u${ch.repeat(16)}`);

    const dir = fs.mkdtempSync(path.join(root, '_tmp_clash'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const bk = await openDb(path.join(dir, 'library.db'));
    await bk.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE wishlist (key TEXT PRIMARY KEY);
        CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, pass_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE user_games (user_id TEXT NOT NULL, game_id TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id))`);
    await bk.run('INSERT INTO users VALUES (?, ?, ?, 0, 5), (?, ?, ?, 0, 6), (?, ?, ?, 1, 7), (?, ?, ?, 0, 8), (?, ?, ?, 0, 9), (?, ?, ?, 0, 10), (?, ?, ?, 0, 11)',
        [a, 'vera', 'leaked-hash', b, 'VERA', '', c, admin.toUpperCase(), '', veraId, 'Renamed Vera', 'other-hash', '../evil', 'Bad', '', d, '  Anna ', '', e, 'Bad\u0001name', '']);
    await bk.run("INSERT INTO user_games VALUES (?, ?, 'a note', 1), (?, ?, 'ghost note', 1), (?, ?, 'veras copy', 1)", [a, SAVE_GAME, stranger, SAVE_GAME, veraId, SAVE_GAME]);
    await bk.close();
    for (const uid of [a, stranger]) {
        fs.mkdirSync(path.join(dir, '_saves', '.people', uid, SAVE_GAME), { recursive: true });
        fs.writeFileSync(path.join(dir, '_saves', '.people', uid, SAVE_GAME, 'RPG%20File1.json'), 'x');
    }
    const res = await restoreBackup(dir, { trash, store: {}, onSave: async () => {} });

    const rows = await db.all('SELECT id, name, pass_hash FROM users ORDER BY created_at, id');
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    assert.deepStrictEqual([byId[veraId].name, byId[veraId].pass_hash], ['Vera', hash], 'свой человек остался как был');
    assert.deepStrictEqual([byId[a].name, byId[b].name, byId[c].name], ['vera (2)', 'VERA (3)', `${admin.toUpperCase()} (2)`]);
    assert.ok([a, b, c].every((id) => byId[id].pass_hash === ''), 'пароль из копии не берётся, даже если он там был');
    assert.strictEqual(byId[d].name, 'Anna', 'пробелы по краям обрезаны: вход ищет имя обрезанным');
    assert.strictEqual(byId[e], undefined, 'имя с управляющим знаком не заводится');
    assert.strictEqual(rows.length, 6, 'Вера и Борис были, четверо пришли, id не по форме не заводится');
    assert.deepStrictEqual(await db.all('SELECT user_id, notes FROM user_games ORDER BY user_id'), [{ user_id: a, notes: 'a note' }, { user_id: veraId, notes: 'veras copy' }].sort((x, y) => x.user_id.localeCompare(y.user_id)));
    assert.strictEqual(res.peopleSaves, 1);
    assert.ok(fs.existsSync(path.join(savesRoot, '.people', a, SAVE_GAME, 'RPG%20File1.json')));
    assert.strictEqual(fs.existsSync(path.join(savesRoot, '.people', stranger)), false, 'папка человека, которого нет, не создаётся');
});
test('личные сейвы: сейвы друга не мешают вопросу «это игра с полки», а при согласии встают на её место вместе с его личным', async (t) => {
    const veraCookie = await personalSetup(t);
    const db = dbService.get();
    const veraId = (await db.get("SELECT id FROM users WHERE name = 'Vera'")).id;
    const [OLD, NEW] = ['Quill_Old_v1', 'Quill_Old_v2'];
    const make = (id) => { fs.mkdirSync(path.join(root, id, 'www'), { recursive: true }); fs.writeFileSync(path.join(root, id, 'www', 'index.html'), id); };
    const people = path.join(root, '_saves', '.people');
    t.after(async () => {
        for (const id of [OLD, NEW]) {
            const del = await call('DELETE', `/api/games/${id}`);
            if (del.data?.trashKey) await call('DELETE', `/api/games/trash/${del.data.trashKey}`);
        }
        fs.rmSync(path.join(root, '_old', OLD), { recursive: true, force: true });
        fs.rmSync(people, { recursive: true, force: true });
        await db.run('DELETE FROM games WHERE id IN (?, ?)', [OLD, NEW]);
    });
    make(OLD);
    await db.run("INSERT INTO games (id, title, playtime, addedAt, ready) VALUES (?, 'Quill Old', 7200, 1, 1)", [OLD]);
    assert.strictEqual((await call('POST', `/api/games/${OLD}/shelf`)).status, 200);
    make(NEW);
    await db.run("INSERT INTO games (id, title, addedAt, ready) VALUES (?, 'Quill Old v2', ?, 1)", [NEW, Date.now() + 1000]);

    // У Веры уже есть сейвы и момент новой игры и её личные записи; у владельца своих нет
    const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(people, veraId, rel)), { recursive: true }); fs.writeFileSync(path.join(people, veraId, rel), text); };
    put(`${NEW}/RPG%20File1.json`, 'vera save');
    put(`.marks/${NEW}/m.json`, 'vera mark');
    await db.run("INSERT INTO user_games (user_id, game_id, playtime, notes, progress, at) VALUES (?, ?, 300, 'vera note', '{\"gold\":5}', 1)", [veraId, NEW]);
    await redisClient.del('api:games:list');
    const seen = (await call('GET', '/api/games')).data.find((g) => g.id === NEW);
    assert.strictEqual(seen.shelfMatch?.id, OLD, 'сейвы друга вопрос не прячут');
    assert.strictEqual((await call('GET', '/api/games', withCookie(veraCookie))).data.find((g) => g.id === NEW).shelfMatch, null, 'а человеку вопрос о библиотеке владельца не задаётся');

    const yes = await call('POST', `/api/games/${NEW}/shelf-match`, { json: { into: OLD, accept: true } });
    assert.deepStrictEqual([yes.status, yes.data.id], [200, OLD]);
    assert.strictEqual(fs.readFileSync(path.join(people, veraId, OLD, 'RPG%20File1.json'), 'utf8'), 'vera save');
    assert.strictEqual(fs.readFileSync(path.join(people, veraId, '.marks', OLD, 'm.json'), 'utf8'), 'vera mark');
    assert.ok(!fs.existsSync(path.join(people, veraId, NEW)) && !fs.existsSync(path.join(people, veraId, '.marks', NEW)));
    const rows = (await db.all('SELECT game_id, playtime, notes, progress FROM user_games WHERE user_id = ? ORDER BY game_id', [veraId])).map((r) => ({ ...r }));
    assert.deepStrictEqual(rows, [
        { game_id: OLD, playtime: 300, notes: 'vera note', progress: '{"gold":5}' },
        { game_id: NEW, playtime: 0, notes: 'vera note', progress: '{"gold":5}' },
    ], 'время ушло к игре с полки, у прежней строки оно обнулено — вернут игру из корзины, счёт не удвоится');
});
test('импорт сейвов: архив больше 50 МБ отклоняется, не доходя до диска', async () => {
    const big = Buffer.alloc(51 * 1024 * 1024, 1);
    const boundary = '----saves51';
    const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="saves"; filename="big.zip"\r\nContent-Type: application/zip\r\n\r\n`);
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    const res = await call('POST', '/api/saves/import/Some_Game', { raw: Buffer.concat([head, big, tail]), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.data.reason, 'saves-too-big');
});
// Сервер распаковывает сейвы через 7zz; в CI его нет — как у тестов копий
test('импорт сейвов: чужой движок — 400 saves-format, смешанный архив берёт подходящие и называет пропущенные', { skip: !hasSevenZip() && 'нет 7zz' }, async () => {
    const { execFileSync } = require('child_process');
    const game = `ImportEngine_${Date.now()}`;
    fs.mkdirSync(path.join(root, game, 'js'), { recursive: true });
    fs.writeFileSync(path.join(root, game, 'js', 'rpg_core.js'), '');
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'imp-'));
    const pack = (name, files) => {
        const dir = path.join(work, name);
        fs.mkdirSync(dir);
        for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), v);
        execFileSync('7zz', ['a', '-tzip', path.join(work, `${name}.zip`), ...Object.keys(files)], { cwd: dir, stdio: 'ignore' });
        return fs.readFileSync(path.join(work, `${name}.zip`));
    };
    const send = (zip) => {
        const boundary = '----impeng';
        const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="saves"; filename="s.zip"\r\nContent-Type: application/zip\r\n\r\n`);
        return call('POST', `/api/saves/import/${game}`, { raw: Buffer.concat([head, zip, Buffer.from(`\r\n--${boundary}--\r\n`)]), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } });
    };
    try {
        const mz = await send(pack('mz', { 'MZ_file1.json': '"a"' }));
        assert.deepStrictEqual([mz.status, mz.data.reason], [400, 'saves-format'], 'MZ-сейвы в MV-игру');
        const mixed = await send(pack('mixed', { 'MZ_file1.json': '"a"', 'RPG%20File1.json': '"b"' }));
        assert.deepStrictEqual([mixed.status, mixed.data.success, mixed.data.skipped], [200, true, 1]);
        assert.strictEqual((await call('GET', `/api/saves/${game}`)).data['RPG File1'].value, '"b"');
    } finally {
        fs.rmSync(path.join(root, game), { recursive: true, force: true });
        fs.rmSync(path.join(root, '_saves', game), { recursive: true, force: true });
        fs.rmSync(work, { recursive: true, force: true });
    }
});
test('вход не принимается, пока идёт восстановление копии', async () => {
    dbService.restoring = true;
    try {
        const res = await login();
        assert.strictEqual(res.status, 503);
    } finally { dbService.restoring = false; }
});

// ---------------------------------------------------------------------------------------------------------------------
// Учётные записи, часть вторая: имя = логин, картинки, закрыть вход / убрать (users.state)
// ---------------------------------------------------------------------------------------------------------------------
// JPEG-заголовок нужного размера: сервер смотрит только на сигнатуру и размер кадра (utils/jpegSize.js), пикселей не читает.
// pad — сколько нулей добавить внутрь, чтобы набрать вес
const jpegOf = (w, h, pad = 0) => Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    Buffer.from([0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]),
    Buffer.alloc(pad), Buffer.from([0xff, 0xd9]),
]);
const SAVES = path.join(root, '_saves');
const avatarFile = (id) => (id === 'owner' ? path.join(SAVES, '.avatar.jpg') : path.join(SAVES, '.people', id, '.avatar.jpg'));
const wipeAvatars = () => {
    fs.rmSync(path.join(SAVES, '.avatar.jpg'), { force: true });
    fs.rmSync(path.join(SAVES, '.people'), { recursive: true, force: true });
};
const nameOfOwner = async () => (await dbService.get().get("SELECT value FROM settings WHERE key = 'admin_user'")).value;
// Вернуть логин владельца прямо в базе: тесты ниже его переименовывают, а остальным нужен прежний
const restoreOwnerName = () => dbService.get().run("UPDATE settings SET value = ? WHERE key = 'admin_user'", [USER]);
const asPerson = async (name, password) => cookieFrom(await loginAs(name, password)).value;
test('имена: «Анна» и «анна» — одно имя (кириллица), невидимые знаки не проходят, NFC; у кого уже два — каждый входит под своим', async (t) => {
    t.after(dropUsers);
    const make = (name, extra = {}) => call('POST', '/api/users', { json: { name, password: 'temp-pass', ...extra } });
    assert.strictEqual((await make('Анна')).status, 200);
    for (const clash of ['анна', 'АННА', ' анна ']) {
        const res = await make(clash);
        assert.deepStrictEqual([res.status, res.data.reason], [409, 'name-taken'], clash);
    }
    // Вход — в любом регистре, если подходит один человек
    await call('POST', `/api/users/${(await dbService.get().get("SELECT id FROM users WHERE name = 'Анна'")).id}/password`, { json: { password: 'anna-pass-1' } });
    assert.strictEqual((await loginAs('аННА', 'anna-pass-1')).status, 200);

    // Невидимые знаки: нулевой ширины, смена направления, мягкий перенос; обычные управляющие
    for (const bad of ['Ан\u200bна', '\u202eBoris', 'Bo\u00adris', 'Bo\u0007ris', 'x'.repeat(41)]) {
        const res = await make(bad);
        assert.deepStrictEqual([res.status, res.data.reason], [400, 'name-bad'], JSON.stringify(bad));
    }
    // «Й» одним знаком и «И» с бревом — одно имя, хранится в NFC; войти можно любым написанием
    const decomposed = 'И\u0306ван';
    const made = await make(decomposed);
    assert.strictEqual(made.data.name, 'Йван'.normalize('NFC'), 'хранится в NFC');
    assert.strictEqual((await make('Й'.normalize('NFC') + 'ван')).status, 409, 'то же имя другим написанием');
    await call('POST', `/api/users/${made.data.id}/password`, { json: { password: 'ivan-pass-1' } });
    assert.strictEqual((await loginAs(decomposed, 'ivan-pass-1')).status, 200);
    assert.strictEqual((await loginAs(made.data.name, 'ivan-pass-1')).status, 200);

    // Уже есть двое с разным регистром (база SQLite для кириллицы их не различает): входят оба, неоднозначное имя — нет
    await dbService.get().run('DELETE FROM users');
    await addUser('Олег', 'oleg-upper-1');
    await addUser('олег', 'oleg-lower-1');
    assert.strictEqual((await loginAs('Олег', 'oleg-upper-1')).status, 200, 'точное имя главнее');
    assert.strictEqual((await loginAs('олег', 'oleg-lower-1')).status, 200);
    const cookieUpper = await asPerson('Олег', 'oleg-upper-1');
    const cookieLower = await asPerson('олег', 'oleg-lower-1');
    assert.strictEqual((await call('GET', '/api/me', withCookie(cookieUpper))).data.name, 'Олег');
    assert.strictEqual((await call('GET', '/api/me', withCookie(cookieLower))).data.name, 'олег');
    assert.strictEqual((await loginAs('ОЛЕГ', 'oleg-upper-1')).status, 401, 'не выбрать из двоих — отказ, а не чужой вход');
    assert.strictEqual((await loginAs('Олег', 'oleg-lower-1')).status, 401, 'пароль соседа не подходит');
});
test('имена: логин владельца сверяется тем же правилом, что у людей — в обе стороны, и вход владельца без учёта регистра', async (t) => {
    t.after(async () => { await dropUsers(); await restoreOwnerName(); });
    const renameSelf = (name) => call('POST', '/api/account/name', { json: { password: PASS, name } });
    assert.strictEqual((await renameSelf('Хозяин')).status, 200);
    assert.strictEqual((await nameOfOwner()), 'Хозяин');
    // Человек с этим именем в другом регистре — нельзя (кириллица: SQLite сама не заметила бы)
    for (const clash of ['хозяин', 'ХОЗЯИН']) assert.strictEqual((await call('POST', '/api/users', { json: { name: clash, password: 'temp-pass' } })).status, 409, clash);
    // И наоборот: владелец не может взять имя человека в другом регистре
    await addUser('Мария', 'maria-pass-1');
    const taken = await renameSelf('мария');
    assert.deepStrictEqual([taken.status, taken.data.reason], [409, 'name-taken']);
    assert.strictEqual((await renameSelf('Хозяин')).status, 200, 'своё же имя — не «занято»');
    assert.strictEqual((await renameSelf('ХОЗЯИН')).status, 200, 'только регистр — можно');
    assert.strictEqual((await loginAs('хозяин', PASS)).status, 200, 'владелец входит и в другом регистре');
    assert.strictEqual((await loginAs('Мария', PASS)).status, 401);
});
test('имя: свою меняют по паролю, входы живут, старое имя не входит, новое входит; чужое, занятое и невидимое — отказ', async (t) => {
    t.after(dropUsers);
    const id = await addUser('Борис', 'boris-pass-1');
    await addUser('Вера', 'vera-pass-1');
    const device1 = await asPerson('Борис', 'boris-pass-1');
    const device2 = await asPerson('Борис', 'boris-pass-1');
    const rename = (json, cookieValue = device1) => call('POST', '/api/account/name', { ...withCookie(cookieValue), json });

    assert.strictEqual((await rename({ name: 'Боря' })).data.reason, 'password-empty');
    const wrong = await rename({ name: 'Боря', password: 'nope' });
    assert.deepStrictEqual([wrong.status, wrong.data.reason], [401, 'wrong-password']);
    assert.strictEqual((await call('GET', '/api/me', withCookie(device1))).data.name, 'Борис', 'с неверным паролем имя не изменилось');
    for (const [name, status, reason] of [['вера', 409, 'name-taken'], ['ВЕРА', 409, 'name-taken'], [USER, 409, 'name-taken'], ['Бо\u200bря', 400, 'name-bad'], ['', 400, 'name-bad']]) {
        const res = await rename({ name, password: 'boris-pass-1' });
        assert.deepStrictEqual([res.status, res.data.reason], [status, reason], JSON.stringify(name));
    }

    const done = await rename({ name: '  Боря ', password: 'boris-pass-1' });
    assert.deepStrictEqual([done.status, done.data], [200, { success: true, name: 'Боря' }]);
    const me = await call('GET', '/api/me', withCookie(device2));
    assert.deepStrictEqual([me.status, me.data.id, me.data.name], [200, id, 'Боря'], 'второе устройство осталось во входе, id тот же');
    assert.strictEqual((await call('GET', '/api/games', withCookie(device1))).status, 200);
    assert.strictEqual((await loginAs('Борис', 'boris-pass-1')).status, 401, 'старое имя не входит');
    assert.strictEqual((await loginAs('боря', 'boris-pass-1')).status, 200);

    // Выбравший пароль только что: имя меняется после первого пароля
    await addUser('Новичок', 'temp-pass', { mustChange: 1 });
    const fresh = await asPerson('Новичок', 'temp-pass');
    const blocked = await rename({ name: 'Другой', password: 'temp-pass' }, fresh);
    assert.deepStrictEqual([blocked.status, blocked.data.reason], [403, 'must-change']);
    // Без входа
    assert.strictEqual((await call('POST', '/api/account/name', { json: { name: 'x', password: 'y' }, auth: false })).status, 401);
});
test('имя: смена идёт через тот же лимит попыток, что и вход — перебор пароля через неё не обходит защиту', async (t) => {
    t.after(dropUsers);
    await addUser('Лев', 'lev-pass-1');
    const lev = await asPerson('Лев', 'lev-pass-1');
    let last;
    // username в теле лимит не обходит: ведро — тот, кто вошёл
    for (let i = 0; i < 11; i++) last = await call('POST', '/api/account/name', { ...withCookie(lev), json: { name: 'Лёва', password: `wrong-${i}`, username: `bucket${i}` } });
    assert.strictEqual(last.status, 429);
    assert.strictEqual((await call('POST', '/api/account/password', { ...withCookie(lev), json: { current: 'wrong', next: 'lev-pass-2', username: 'other' } })).status, 429, 'у смены пароля — то же ведро');
    forgetLoginAttempts();
    assert.strictEqual((await call('POST', '/api/account/name', { ...withCookie(lev), json: { name: 'Лёва', password: 'lev-pass-1' } })).status, 200);
});
test('имя: главный администратор переименовывает себя — login в settings, входы живут; других — без пароля, с тем же правилом', async (t) => {
    t.after(async () => { await dropUsers(); await restoreOwnerName(); });
    const id = await addUser('Дмитрий', 'dima-pass-1');
    const dima = await asPerson('Дмитрий', 'dima-pass-1');

    const me = await call('POST', '/api/account/name', { json: { password: PASS, name: 'Админ' } });
    assert.deepStrictEqual([me.status, me.data.name], [200, 'Админ']);
    assert.strictEqual(await nameOfOwner(), 'Админ');
    assert.strictEqual((await call('GET', '/api/me')).data.name, 'Админ', 'сессия владельца осталась');
    assert.strictEqual((await loginAs(USER, PASS)).status, 401);
    assert.strictEqual((await loginAs('Админ', PASS)).status, 200);
    assert.strictEqual((await call('GET', '/api/users')).data[0].name, 'Админ');
    await restoreOwnerName();

    // Чужое имя: пароль не нужен, но права нужны
    const patch = (who, json, extra = {}) => call('PATCH', `/api/users/${who}`, { json, ...extra });
    assert.deepStrictEqual((await patch(id, { name: 'Дима' })).data, { success: true, name: 'Дима' });
    assert.strictEqual((await call('GET', '/api/me', withCookie(dima))).data.name, 'Дима', 'вход человека живёт');
    assert.strictEqual((await loginAs('Дмитрий', 'dima-pass-1')).status, 401);
    assert.strictEqual((await loginAs('дима', 'dima-pass-1')).status, 200);
    assert.strictEqual((await patch(id, { name: USER.toUpperCase() })).data.reason, 'name-taken');
    assert.strictEqual((await patch(id, { name: 'Ди\u200bма' })).data.reason, 'name-bad');
    assert.strictEqual((await patch('owner', { name: 'Кто-то' })).status, 404, 'владельца здесь нет — он меняет себя сам');
    assert.strictEqual((await patch('unope', { name: 'Кто-то' })).status, 404);
    assert.strictEqual((await patch(id, { name: 'Взлом' }, withCookie(dima))).data.reason, 'owner-only');
});
test('картинка: проверки (не JPEG, огромный кадр, больше 256 КБ), заголовки, хозяин и главный администратор; файл лежит под _saves', async (t) => {
    t.after(async () => { await dropUsers(); wipeAvatars(); });
    const veraId = await addUser('Вера', 'vera-pass-1');
    const borisId = await addUser('Борис', 'boris-pass-1');
    const vera = await asPerson('Вера', 'vera-pass-1');
    const boris = await asPerson('Борис', 'boris-pass-1');
    const put = (raw, cookieValue = vera, url = '/api/account/avatar') => call('PUT', url, { ...(cookieValue === null ? { auth: false } : withCookie(cookieValue)), raw });

    for (const [what, raw] of [['PNG', PNG], ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')], ['пусто', Buffer.alloc(0)], ['кадр 5000×5000', jpegOf(5000, 5000)], ['кадр 513', jpegOf(513, 256)], ['без размера', Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0, 0, 0, 0, 0, 0, 0, 0])]]) {
        const res = await put(raw);
        assert.deepStrictEqual([res.status, res.data?.reason], [400, 'avatar-bad'], what);
    }
    assert.strictEqual((await put(jpegOf(256, 256, 300 * 1024))).status, 413, 'больше 256 КБ');
    assert.strictEqual(fs.existsSync(avatarFile(veraId)), false, 'ничего не записано');
    assert.strictEqual((await put(jpegOf(256, 256), null)).status, 401);

    const good = jpegOf(256, 256, 1000);
    const done = await put(good);
    assert.strictEqual(done.status, 200);
    assert.ok(Number.isInteger(done.data.avatar) && done.data.avatar > 0);
    assert.ok(fs.existsSync(avatarFile(veraId)), 'в _saves/.people/<id>/.avatar.jpg');
    assert.strictEqual((await call('GET', '/api/me', withCookie(vera))).data.avatar, done.data.avatar, '/me несёт версию');

    const got = await call('GET', `/api/avatars/${veraId}?v=${done.data.avatar}`, withCookie(vera));
    assert.deepStrictEqual([got.status, got.headers['content-type'], got.headers['x-content-type-options']], [200, 'image/jpeg', 'nosniff']);
    assert.strictEqual(got.headers['cache-control'], 'private, max-age=604800');
    assert.ok(got.raw.equals(good), 'тот же файл, что прислали');
    // Главный администратор видит; другой человек и вошедший без входа — нет
    assert.strictEqual((await call('GET', `/api/avatars/${veraId}`)).status, 200);
    const other = await call('GET', `/api/avatars/${veraId}`, withCookie(boris));
    assert.deepStrictEqual([other.status, other.data.reason], [403, 'not-yours']);
    assert.strictEqual((await call('GET', `/api/avatars/${veraId}`, { auth: false })).status, 401);
    // Не картинка Бориса — у него её нет
    assert.strictEqual((await call('GET', `/api/avatars/${borisId}`, withCookie(boris))).status, 404);
    // Плохие id не доходят до диска
    for (const id of ['..%2F..%2Fetc', 'u123', 'owner%00', `${veraId}x`, 'U0000000000000000', '.']) {
        const res = await call('GET', `/api/avatars/${id}`);
        assert.ok([400, 404].includes(res.status), `${id}: ${res.status}`);
    }
    // Тот же файл общий адрес библиотеки не отдаёт: _saves закрыт
    assert.strictEqual((await call('GET', `/_saves/.people/${veraId}/.avatar.jpg`)).status === 200, false);

    // Своя картинка владельца — в корне _saves
    assert.strictEqual((await put(jpegOf(256, 256), cookie)).status, 200);
    assert.ok(fs.existsSync(avatarFile('owner')));
    assert.strictEqual((await call('GET', '/api/avatars/owner')).status, 200);
    assert.strictEqual((await call('GET', '/api/avatars/owner', withCookie(vera))).data.reason, 'not-yours');
    assert.strictEqual((await call('GET', '/api/users')).data[0].avatar > 0, true, 'в списке людей — версия');

    // Убрать: файл стёрт, версия пустая, адрес отвечает 404
    assert.strictEqual((await call('DELETE', '/api/account/avatar', withCookie(vera))).status, 200);
    assert.strictEqual(fs.existsSync(avatarFile(veraId)), false);
    assert.strictEqual((await call('GET', '/api/me', withCookie(vera))).data.avatar, null);
    assert.strictEqual((await call('GET', `/api/avatars/${veraId}`)).status, 404);
    assert.strictEqual((await call('DELETE', '/api/account/avatar', withCookie(vera))).status, 200, 'повторно — не ошибка');

    // Главный администратор ставит и убирает чужую
    assert.strictEqual((await put(good, cookie, `/api/users/${borisId}/avatar`)).status, 200);
    assert.ok(fs.existsSync(avatarFile(borisId)));
    assert.strictEqual((await put(good, vera, `/api/users/${borisId}/avatar`)).data.reason, 'owner-only');
    assert.strictEqual((await put(good, cookie, '/api/users/unope/avatar')).status, 404);
    assert.strictEqual((await put(PNG, cookie, `/api/users/${borisId}/avatar`)).status, 400);
    assert.strictEqual((await call('DELETE', `/api/users/${borisId}/avatar`)).status, 200);
    assert.strictEqual(fs.existsSync(avatarFile(borisId)), false);
});
test('картинка: ссылка вместо файла не отдаётся и в версию не попадает', async (t) => {
    t.after(async () => { await dropUsers(); wipeAvatars(); });
    const id = await addUser('Нина', 'nina-pass-1');
    const nina = await asPerson('Нина', 'nina-pass-1');
    const secret = path.join(root, 'secret-target.jpg');
    fs.writeFileSync(secret, jpegOf(256, 256));
    t.after(() => fs.rmSync(secret, { force: true }));
    fs.mkdirSync(path.dirname(avatarFile(id)), { recursive: true });
    fs.symlinkSync(secret, avatarFile(id));
    assert.strictEqual((await call('GET', `/api/avatars/${id}`, withCookie(nina))).status, 404);
    assert.strictEqual((await call('GET', '/api/me', withCookie(nina))).data.avatar, null);
});
test('картинка и копия: аватар возвращается, свой не затирается; не JPEG и ссылка из архива игнорируются; старая копия без state и без людей — без ошибки', async (t) => {
    t.after(async () => { await dropUsers(); wipeAvatars(); });
    const { restoreBackup } = require('./src/routes/backup.js');
    const { trash } = require('./src/routes/games.js');
    const db = dbService.get();
    const veraId = await addUser('Вера', 'vera-pass-1');
    const borisId = await addUser('Борис', 'boris-pass-1');
    const [a, b] = ['a', 'b'].map((ch) => `u${ch.repeat(16)}`);
    const mine = jpegOf(256, 256, 11);
    fs.mkdirSync(path.dirname(avatarFile(veraId)), { recursive: true });
    fs.writeFileSync(avatarFile(veraId), mine);
    fs.writeFileSync(path.join(SAVES, '.avatar.jpg'), mine);

    // Копия прежней версии: users без state, без must_change и без created_at — только id и name
    const dir = fs.mkdtempSync(path.join(root, '_tmp_avbk'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const bk = await openDb(path.join(dir, 'library.db'));
    await bk.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE wishlist (key TEXT PRIMARY KEY);
        CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, pass_hash TEXT NOT NULL)`);
    await bk.run('INSERT INTO users VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?), (?, ?, ?)', [veraId, 'Вера', '', borisId, 'Борис', '', a, 'Анна', '', b, 'Богдан', '']);
    await bk.close();
    const fromSaves = path.join(dir, '_saves');
    const theirs = jpegOf(200, 200, 33);
    fs.mkdirSync(path.join(fromSaves, '.people', veraId), { recursive: true });
    fs.mkdirSync(path.join(fromSaves, '.people', borisId), { recursive: true });
    fs.mkdirSync(path.join(fromSaves, '.people', a), { recursive: true });
    fs.mkdirSync(path.join(fromSaves, '.people', b), { recursive: true });
    fs.writeFileSync(path.join(fromSaves, '.avatar.jpg'), theirs);
    fs.writeFileSync(path.join(fromSaves, '.people', veraId, '.avatar.jpg'), theirs);
    fs.writeFileSync(path.join(fromSaves, '.people', borisId, '.avatar.jpg'), theirs);
    fs.writeFileSync(path.join(fromSaves, '.people', a, '.avatar.jpg'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    fs.symlinkSync(path.join(root, 'secret-target.jpg'), path.join(fromSaves, '.people', b, '.avatar.jpg'));
    fs.writeFileSync(path.join(root, 'secret-target.jpg'), jpegOf(100, 100));
    t.after(() => fs.rmSync(path.join(root, 'secret-target.jpg'), { force: true }));

    const res = await restoreBackup(dir, { trash, store: { importSaves: async () => {} }, onSave: async () => {} });
    assert.strictEqual(res.peopleSaves, 0);
    assert.ok(fs.readFileSync(path.join(SAVES, '.avatar.jpg')).equals(mine), 'своя картинка владельца не затёрта');
    assert.ok(fs.readFileSync(avatarFile(veraId)).equals(mine), 'и человека тоже');
    assert.ok(fs.readFileSync(avatarFile(borisId)).equals(theirs), 'у Бориса своей не было — вернулась из копии');
    assert.strictEqual(fs.existsSync(avatarFile(a)), false, 'не JPEG из архива проигнорирован');
    assert.strictEqual(fs.existsSync(avatarFile(b)), false, 'ссылка из архива проигнорирована');
    // Люди из копии без столбцов state и must_change заведены без ошибки
    const rows = await db.all('SELECT id, name, state, must_change FROM users WHERE id IN (?, ?) ORDER BY id', [a, b]);
    assert.deepStrictEqual(rows.map((r) => ({ ...r })), [{ id: a, name: 'Анна', state: '', must_change: 0 }, { id: b, name: 'Богдан', state: '', must_change: 0 }]);
});
test('копия и люди: state возвращается у заведённых из копии; у своего человека остаётся свой', async (t) => {
    t.after(async () => { await dropUsers(); });
    const { restoreBackup } = require('./src/routes/backup.js');
    const { trash } = require('./src/routes/games.js');
    const db = dbService.get();
    const mineId = await addUser('Свой', 'own-pass-1');
    await db.run("UPDATE users SET state = 'locked' WHERE id = ?", [mineId]);
    const [a, b, c] = ['a', 'b', 'c'].map((ch) => `u${ch.repeat(16)}`);
    const dir = fs.mkdtempSync(path.join(root, '_tmp_statebk'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const bk = await openDb(path.join(dir, 'library.db'));
    await bk.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE wishlist (key TEXT PRIMARY KEY);
        CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, pass_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT '')`);
    await bk.run("INSERT INTO users VALUES (?, 'Свой', 'h', 0, 1, ''), (?, 'Закрытая', 'h', 0, 2, 'locked'), (?, 'Удалённый', 'h', 0, 3, 'removed'), (?, 'Странный', 'h', 0, 4, 'admin')", [mineId, a, b, c]);
    await bk.close();
    await restoreBackup(dir, { trash, store: {}, onSave: async () => {} });
    const states = Object.fromEntries((await db.all('SELECT id, state FROM users')).map((r) => [r.id, r.state]));
    assert.deepStrictEqual(states, { [mineId]: 'locked', [a]: 'locked', [b]: 'removed', [c]: '' }, 'свой — как есть; чужие — из копии; незнакомое значение — обычный');
    // Имя удалённого занято и после восстановления
    assert.strictEqual((await call('POST', '/api/users', { json: { name: 'удалённый', password: 'temp-pass' } })).data.reason, 'name-removed');
});
test('закрыть вход: входы и сокеты рвутся, пароль нужен для ответа «закрыт», открыть — тот же пароль; сброс пароля не открывает', async (t) => {
    t.after(dropUsers);
    const id = await addUser('Тимур', 'timur-pass-1');
    const phone = await asPerson('Тимур', 'timur-pass-1');
    const laptop = await asPerson('Тимур', 'timur-pass-1');
    const lock = (state, extra = {}) => call('POST', `/api/users/${id}/state`, { json: { state }, ...extra });
    const hash = () => dbService.get().get('SELECT pass_hash FROM users WHERE id = ?', [id]).then((r) => r.pass_hash);
    const before = await hash();

    assert.strictEqual((await lock('closed')).status, 400);
    assert.strictEqual((await call('POST', '/api/users/unope/state', { json: { state: 'locked' } })).status, 404);
    assert.strictEqual((await call('POST', '/api/users/owner/state', { json: { state: 'locked' } })).status, 404, 'главного администратора закрыть нельзя');
    assert.strictEqual((await lock('locked', withCookie(phone))).data.reason, 'owner-only');

    assert.deepStrictEqual((await lock('locked')).data, { success: true, state: 'locked' });
    for (const device of [phone, laptop]) assert.strictEqual((await call('GET', '/api/games', withCookie(device))).status, 401, 'вход стёрт');
    assert.strictEqual((await dbService.get().get('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', [id])).n, 0);
    const right = await loginAs('Тимур', 'timur-pass-1');
    assert.deepStrictEqual([right.status, right.data.reason, right.headers['set-cookie']], [403, 'account-locked', undefined]);
    const wrong = await loginAs('Тимур', 'wrong');
    const nobody = await loginAs('Никто', 'timur-pass-1');
    assert.deepStrictEqual([wrong.status, nobody.status], [401, 401], 'без верного пароля «закрыт» не говорят');
    assert.deepStrictEqual(wrong.data, nobody.data);
    assert.strictEqual(await hash(), before, 'пароль на месте');

    // Список: закрытый виден с state, /me владельца считает его человеком
    const listed = (await call('GET', '/api/users')).data.find((u) => u.id === id);
    assert.deepStrictEqual([listed.state, listed.role, listed.isOwner], ['locked', 'user', false]);
    assert.strictEqual((await call('GET', '/api/me')).data.shared, true);

    // Сброс пароля не открывает вход
    assert.strictEqual((await call('POST', `/api/users/${id}/password`, { json: { password: 'again-pass' } })).status, 200);
    assert.strictEqual((await dbService.get().get('SELECT state FROM users WHERE id = ?', [id])).state, 'locked');
    assert.strictEqual((await loginAs('Тимур', 'again-pass')).data.reason, 'account-locked');

    // Открыть: пароль — тот, что был
    assert.strictEqual((await lock('')).status, 200);
    assert.strictEqual((await loginAs('Тимур', 'again-pass')).status, 200);
    assert.strictEqual((await loginAs('Тимур', 'timur-pass-1')).status, 401);
});
test('закрыть вход: вкладка закрытого человека отключается, а владелец узнаёт об изменениях событием people-changed', async (t) => {
    t.after(dropUsers);
    const WebSocket = require('ws');
    const sockets = ioServer.listen(0, '127.0.0.1');
    await new Promise((r) => sockets.once('listening', r));
    t.after(() => { for (const s of io.sockets.sockets.values()) s.disconnect(true); sockets.close(); });
    const connect = async (token) => {
        const ws = new WebSocket(`ws://127.0.0.1:${sockets.address().port}/socket.io/?EIO=4&transport=websocket`, { headers: { cookie: `${COOKIE}=${token}` } });
        const events = [];
        ws.events = events;
        ws.closed = new Promise((r) => ws.on('close', r));
        await new Promise((resolve, reject) => {
            ws.on('error', reject);
            ws.on('message', (d) => {
                const text = d.toString();
                if (text.startsWith('0{')) ws.send('40');
                else if (text.startsWith('40')) resolve();
                else if (text === '2') ws.send('3');
                else if (text.startsWith('42')) events.push(JSON.parse(text.slice(2))[0]);
            });
        });
        return ws;
    };
    const id = await addUser('Ульяна', 'ulia-pass-1');
    const mine = await connect(cookie);
    const hers = await connect(await asPerson('Ульяна', 'ulia-pass-1'));
    const settle = () => new Promise((r) => setTimeout(r, 300));
    const heard = (ws) => ws.events.filter((e) => e === 'account-changed' || e === 'people-changed');
    await settle();
    mine.events.length = 0; hers.events.length = 0;

    // Она сама меняет имя: ей — account-changed, владельцу — people-changed
    const herCookie = await asPerson('Ульяна', 'ulia-pass-1');
    assert.strictEqual((await call('POST', '/api/account/name', { ...withCookie(herCookie), json: { password: 'ulia-pass-1', name: 'Юля' } })).status, 200);
    await settle();
    assert.deepStrictEqual([heard(hers), heard(mine)], [['account-changed'], ['people-changed']]);

    // Администратор переименовывает: тем же образом
    mine.events.length = 0; hers.events.length = 0;
    await call('PATCH', `/api/users/${id}`, { json: { name: 'Ульяна' } });
    await settle();
    assert.deepStrictEqual([heard(hers), heard(mine)], [['account-changed'], ['people-changed']]);

    // Закрытие: её вкладка отключается, других людей это не касается, владельцу — people-changed
    mine.events.length = 0;
    await call('POST', `/api/users/${id}/state`, { json: { state: 'locked' } });
    await hers.closed;
    assert.deepStrictEqual(heard(mine), ['people-changed']);
    assert.strictEqual(mine.readyState, WebSocket.OPEN);
});
test('убрать: человек уходит из /me.shared, имя за ним занято, данные на месте, вернуть — тот же пароль и сейвы', async (t) => {
    t.after(dropUsers);
    const id = await addUser('Эльвира', 'elvira-pass-1');
    const db = dbService.get();
    await db.run("INSERT INTO user_games (user_id, game_id, rating, notes, at) VALUES (?, ?, 4, 'моя заметка', 1)", [id, GAME]);
    const folder = path.join(SAVES, '.people', id, GAME);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'RPG%20File1.json'), 'сейв');
    t.after(() => fs.rmSync(path.join(SAVES, '.people'), { recursive: true, force: true }));
    const remove = (state) => call('POST', `/api/users/${id}/state`, { json: { state } });

    assert.strictEqual((await call('GET', '/api/me')).data.shared, true);
    assert.strictEqual((await remove('removed')).status, 200);
    assert.strictEqual((await call('GET', '/api/me')).data.shared, false, 'убранный в счёт не идёт: экран снова как у одного');
    assert.strictEqual((await loginAs('Эльвира', 'elvira-pass-1')).data.reason, 'account-locked');
    assert.strictEqual((await call('GET', '/api/users')).data.find((u) => u.id === id).state, 'removed');
    // Имя занято: создать и переименовать на него нельзя, сказано, что делать
    const again = await call('POST', '/api/users', { json: { name: 'эльвира', password: 'temp-pass' } });
    assert.deepStrictEqual([again.status, again.data.reason], [409, 'name-removed']);
    await addUser('Другая', 'other-pass-1');
    const otherId = (await db.get("SELECT id FROM users WHERE name = 'Другая'")).id;
    assert.strictEqual((await call('PATCH', `/api/users/${otherId}`, { json: { name: 'Эльвира' } })).data.reason, 'name-removed');
    // Данные целы, в копию они попадают (папка и строки не тронуты)
    assert.strictEqual(fs.readFileSync(path.join(folder, 'RPG%20File1.json'), 'utf8'), 'сейв');
    assert.deepStrictEqual((await db.all('SELECT rating, notes FROM user_games WHERE user_id = ?', [id])).map((r) => ({ ...r })), [{ rating: 4, notes: 'моя заметка' }]);
    // Слияние копий игр продолжает переносить его строки (movePeople ищет по папкам, а не по списку людей)
    const personal = require('./src/services/personal.js');
    await personal.carry(GAME, 'Merge_Target', { progress: new Set([id]), db });
    assert.strictEqual((await db.get('SELECT notes FROM user_games WHERE user_id = ? AND game_id = ?', [id, 'Merge_Target'])).notes, 'моя заметка');
    await db.run("DELETE FROM user_games WHERE game_id = 'Merge_Target'");

    // Вернуть
    assert.strictEqual((await remove('')).status, 200);
    assert.strictEqual((await call('GET', '/api/me')).data.shared, true);
    const back = await loginAs('Эльвира', 'elvira-pass-1');
    assert.strictEqual(back.status, 200);
    assert.strictEqual(fs.readFileSync(path.join(folder, 'RPG%20File1.json'), 'utf8'), 'сейв');
});
test('идёт восстановление копии: запись людей, имён и картинок отвечает 503, чтение работает', async (t) => {
    t.after(dropUsers);
    const id = await addUser('Рита', 'rita-pass-1');
    const rita = await asPerson('Рита', 'rita-pass-1');
    dbService.restoring = true;
    try {
        for (const [method, url, extra] of [
            ['POST', '/api/users', { json: { name: 'Новый', password: 'temp-pass' } }],
            ['PATCH', `/api/users/${id}`, { json: { name: 'Новая' } }],
            ['POST', `/api/users/${id}/state`, { json: { state: 'locked' } }],
            ['POST', `/api/users/${id}/password`, { json: { password: 'temp-pass' } }],
            ['PUT', `/api/users/${id}/avatar`, { raw: jpegOf(64, 64) }],
            ['POST', '/api/account/name', { ...withCookie(rita), json: { name: 'Новая', password: 'rita-pass-1' } }],
            ['PUT', '/api/account/avatar', { ...withCookie(rita), raw: jpegOf(64, 64) }],
            ['DELETE', '/api/account/avatar', withCookie(rita)],
        ]) {
            const res = await call(method, url, extra);
            assert.deepStrictEqual([res.status, res.data?.reason], [503, 'restoring'], `${method} ${url}`);
        }
        assert.strictEqual((await call('GET', '/api/users')).status, 200);
    } finally { dbService.restoring = false; }
    assert.strictEqual((await dbService.get().get('SELECT name, state FROM users WHERE id = ?', [id])).name, 'Рита');
});
test('адрес картинок библиотеки: не главному администратору закрыты _trash, _old, _inbox и _tmp_uploads, обложки (и обложка игры с полки) открыты', async (t) => {
    t.after(dropUsers);
    await addUser('Гость', 'guest-pass-1');
    const guest = await asPerson('Гость', 'guest-pass-1');
    const put = (rel) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), PNG); };
    const files = ['_trash/1-X/game/cover.png', '_old/X/2025/cover.png', '_inbox/_failed/cover.png', '_tmp_uploads/part/cover.png'];
    files.forEach(put);
    t.after(() => { for (const f of files) fs.rmSync(path.join(root, f.split('/')[0], f.split('/')[1]), { recursive: true, force: true }); });
    for (const rel of files) {
        assert.strictEqual((await call('GET', `/${rel}`)).status, 200, `главный администратор: ${rel}`);
        assert.strictEqual((await call('GET', `/${rel}`, withCookie(guest))).status, 403, `человек: ${rel}`);
        // Обход через соседнюю папку: после resolve это тот же путь
        assert.notStrictEqual((await call('GET', `/${GAME}/..${'/'}${rel}`, withCookie(guest))).status, 200, `обход: ${rel}`);
        assert.strictEqual((await call('GET', `/${rel}`, { auth: false })).status, 401);
    }
    // Обложка из _media человеку отдаётся, как раньше
    assert.strictEqual((await call('GET', `/_media/${GAME}/cover-0123456789.png`, withCookie(guest))).status, 200);
    assert.strictEqual((await call('GET', `/_media/${GAME}/cover-0123456789.png?w=360`, withCookie(guest))).status, 200);

    // Игра на полке: «На полку» копирует обложку в _media, и карточка у человека её показывает
    const ID = 'Shelf_Cover_Guest';
    fs.mkdirSync(path.join(root, ID, 'www'), { recursive: true });
    fs.writeFileSync(path.join(root, ID, 'www', 'index.html'), 'x');
    fs.writeFileSync(path.join(root, ID, 'cover.png'), PNG);
    await dbService.get().run("INSERT INTO games (id, title, cover, addedAt, ready) VALUES (?, 'Shelf Cover', ?, 1, 1)", [ID, `${ID}/cover.png`]);
    const shelved = await call('POST', `/api/games/${ID}/shelf`);
    t.after(async () => {
        await call('DELETE', `/api/games/${ID}`);
        if (shelved.data?.trashKey) await call('DELETE', `/api/games/trash/${shelved.data.trashKey}`);
        await dbService.get().run('DELETE FROM games WHERE id = ?', [ID]);
    });
    assert.strictEqual(shelved.status, 200);
    const card = (await call('GET', '/api/games', withCookie(guest))).data.find((g) => g.id === ID);
    assert.match(card.cover, /^_media\//, 'обложка полки — не из корзины');
    assert.strictEqual((await call('GET', `/${card.cover}`, withCookie(guest))).status, 200);
});
test('внешние каталоги: человеку не больше 20 запросов в минуту, владельцу без счёта', async (t) => {
    const vera = await personalSetup(t);
    let last;
    for (let i = 0; i < 21; i++) last = await call('GET', '/api/itch/game?url=https%3A%2F%2Fmoon-studio.itch.io%2Fx', withCookie(vera));
    assert.strictEqual(last.status, 429);
    assert.strictEqual(last.data.reason, 'catalog-busy');
    assert.notStrictEqual((await call('GET', '/api/itch/game?url=https%3A%2F%2Fmoon-studio.itch.io%2Fx')).status, 429);
});
test('вход: ведро попыток не зависит от пробелов по краям и регистра имени (кириллица тоже)', async (t) => {
    t.after(dropUsers);
    await addUser('Лев', 'lev-pass-1');
    const variants = ['Лев', 'лев', ' Лев', 'ЛЕВ ', 'лЕв', 'Лев  ', '  лев', 'ЛЕВ', 'лев ', ' ЛЕВ '];
    for (const v of variants) assert.strictEqual((await loginAs(v, 'wrong')).status, 401, v);
    const blocked = await loginAs('Лев ', 'lev-pass-1');
    assert.strictEqual(blocked.status, 429, 'одиннадцатая попытка под любым написанием — в том же ведре');
});
test('имена: два запроса разом на «Ирина» и «ирина» — проходит один (создание и переименование)', async (t) => {
    t.after(dropUsers);
    const make = (name) => call('POST', '/api/users', { json: { name, password: 'temp-pass' } });
    const made = await Promise.all([make('Ирина'), make('ирина')]);
    assert.deepStrictEqual(made.map((r) => r.status).sort(), [200, 409]);
    assert.strictEqual((await dbService.get().get("SELECT COUNT(*) AS n FROM users WHERE name IN ('Ирина', 'ирина')")).n, 1);

    const a = await addUser('Первый', 'first-pass-1');
    const b = await addUser('Второй', 'second-pass-1');
    const renamed = await Promise.all([a, b].map((id, i) => call('PATCH', `/api/users/${id}`, { json: { name: i ? 'зоя' : 'Зоя' } })));
    assert.deepStrictEqual(renamed.map((r) => r.status).sort(), [200, 409]);
    const names = (await dbService.get().all("SELECT name FROM users WHERE id IN (?, ?)", [a, b])).map((r) => r.name);
    assert.strictEqual(names.filter((n) => n.toLowerCase() === 'зоя').length, 1);
});
test('сессия закрытого или убранного человека не служит ключом игры (findById), даже если запись о входе уцелела', async (t) => {
    t.after(dropUsers);
    const sessions = require('./src/utils/sessions.js');
    const id = await addUser('Тоня', 'tonya-pass-1');
    const made = await sessions.create(id);
    assert.ok(await sessions.findById(made.id), 'открытый человек — ключ годится');
    for (const state of ['locked', 'removed']) {
        await dbService.get().run('UPDATE users SET state = ? WHERE id = ?', [state, id]);
        assert.strictEqual(await sessions.findById(made.id), null, state);
    }
    await dbService.get().run("UPDATE users SET state = '' WHERE id = ?", [id]);
    assert.ok(await sessions.findById(made.id));
    const mine = await sessions.create(sessions.OWNER);
    assert.ok(await sessions.findById(mine.id), 'у главного администратора строки в users нет — ключ годится');
});
test('человек с обязательной сменой пароля: имя, картинка и чтение картинки закрыты ответом must-change', async (t) => {
    t.after(dropUsers);
    await addUser('Новенький', 'temp-pass', { mustChange: 1 });
    const fresh = await asPerson('Новенький', 'temp-pass');
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const calls = [
        call('POST', '/api/account/name', { ...withCookie(fresh), json: { name: 'Другой', password: 'temp-pass' } }),
        call('PUT', '/api/account/avatar', { ...withCookie(fresh), raw: jpeg }),
        call('GET', '/api/avatars/owner', withCookie(fresh)),
    ];
    for (const res of await Promise.all(calls)) assert.deepStrictEqual([res.status, res.data?.reason], [403, 'must-change']);
});
test('убрать: переименовать убранного человека может главный администратор; имя за ним остаётся занятым', async (t) => {
    t.after(dropUsers);
    const id = await addUser('Старое', 'old-pass-1');
    await call('POST', `/api/users/${id}/state`, { json: { state: 'removed' } });
    const done = await call('PATCH', `/api/users/${id}`, { json: { name: 'Новое' } });
    assert.deepStrictEqual([done.status, done.data.name], [200, 'Новое']);
    const clash = await call('POST', '/api/users', { json: { name: 'новое', password: 'temp-pass' } });
    assert.deepStrictEqual([clash.status, clash.data.reason], [409, 'name-removed']);
});
// ============================================================================
// Доступ к играм по людям: ограниченный человек видит только открытые ему игры, а закрытая закрыта по-настоящему —
// не только убрана из списка (services/gameAccess.js, utils/access.js)
// ============================================================================
const gameAccess = require('./src/services/gameAccess.js');
const OPEN = 'Open_Game';
const HID = 'Zqx_Hidden_Canary';
const NOPE = 'Nope_Game_Zz';
// Чего человек с ограниченным набором не должен увидеть ни в одном ответе: имя папки, название, автор, описание, имя файла картинки и
// слово из ссылки на тему. Регистр разный нарочно: поле запроса, которое маршрут повторит в ответе, не должно выдать себя за утечку
const NEEDLES = [HID, 'Zqx Canary Title', 'Zqx Studio', 'ZqxDescr', 'zqxsecret', 'zqxthread'];
const QUERY = 'q=zqx+canary&name=ZQX+STUDIO&search=zqxsecret&id=9988776&source=itch&title=zqx+canary+title&f=x.png&ui=en&tag=zqxtag&key=x';
// Две игры на диске и в базе: открытая и «секретная» со всеми приметами. Люди — по именам; ничего другого тест не трогает
async function accessSetup(t, { people = true } = {}) {
    const db = dbService.get();
    access.flags.accountsOn = true;
    const dirs = (id) => ({ www: path.join(root, id, 'www'), media: path.join(root, '_media', id) });
    const cleanup = async () => {
        for (const id of [OPEN, HID, 'Zqx_New_Game']) {
            await gallery.forget(id).catch(() => {});
            await db.run('DELETE FROM games WHERE id = ?', [id]);
            fs.rmSync(path.join(root, id), { recursive: true, force: true });
            fs.rmSync(path.join(root, '_media', id), { recursive: true, force: true });
        }
        for (const dir of ['_old', '_trash']) fs.rmSync(path.join(root, dir), { recursive: true, force: true });
        await db.run('DELETE FROM user_game_access');
        await db.run('DELETE FROM user_games');
        await db.run('DELETE FROM user_gallery_favorites');
        await db.run('DELETE FROM user_wishlist');
        fs.rmSync(path.join(root, '_saves', '.people'), { recursive: true, force: true });
        await redisClient.del('api:games:list');
        await dropUsers();
    };
    const gallery = require('./src/services/gallery.js');
    const make = async (id, fields) => {
        const { www, media } = dirs(id);
        fs.mkdirSync(path.join(www, 'img', 'pictures'), { recursive: true });
        fs.mkdirSync(path.join(www, 'data'), { recursive: true });
        fs.mkdirSync(media, { recursive: true });
        fs.writeFileSync(path.join(www, 'index.html'), '<html><body></body></html>');
        fs.writeFileSync(path.join(www, 'data', 'System.json'), '{}');
        fs.writeFileSync(path.join(www, 'img', 'pictures', fields.file), PNG);
        fs.writeFileSync(path.join(root, id, 'cover.jpg'), PNG);
        fs.writeFileSync(path.join(media, 'cover-0123456789.png'), PNG);
        await db.run(
            `INSERT OR REPLACE INTO games (id, title, cover, developer, tags, description, link, rating, lastPlayed, addedAt, scraped, ready, size, meta_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 1, 1, 1024, 'ok')`,
            [id, fields.title, `_media/${id}/cover-0123456789.png`, fields.developer, JSON.stringify(fields.tags), fields.descr || '', fields.link, fields.at]
        );
        await gallery.forget(id);
        await gallery.build(id).promise;
    };
    await cleanup();
    t.after(cleanup);
    await make(OPEN, { file: 'open.png', title: 'Open Title', developer: 'Open Dev', tags: ['OpenTag'], link: '', at: 2000 });
    await make(HID, {
        file: 'zqxsecret.png', title: 'Zqx Canary Title', developer: 'Zqx Studio', tags: ['ZqxTag'], descr: 'ZqxDescr text', at: 3000,
        link: 'https://zqxstudio.itch.io/zqxthread',
    });
    fs.writeFileSync(path.join(dirs(HID).www, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'Zqx Map Needle' }]));
    await redisClient.del('api:games:list');

    // Человек: имя, ограниченный список (null — все игры), кука
    const made = [];
    const person = async (name, games = null) => {
        const id = await addUser(name, `${name}-pass-1`);
        if (games) await gameAccess.replace(id, { limited: true, games });
        const who = { id, name, cookie: cookieFrom(await loginAs(name, `${name}-pass-1`)).value };
        who.as = withCookie(who.cookie);
        made.push(who);
        return who;
    };
    return { db, dirs, person, make, cleanup, gallery };
}
// Маршруты за замком из самого приложения (routesBehindGate выше): GET, которые человеку можно. Путь — с подставленным id игры
const gameRoutesOf = (method) => routesBehindGate().filter((r) => r.method === method && access.userMay(method, r.path.replace(/^\/api/, '').replace(/:[A-Za-z]+/g, 'x')));
const withId = (p, id) => p.replace(/\/:(?:id|gameId)\b/g, `/${encodeURIComponent(id)}`).replace(/:[A-Za-z]+/g, 'x');
const needlesIn = (res, sent) => {
    // Адрес, который мы сами послали, маршрут вправе повторить (страница ошибки, подпись): его не считаем
    let text = res.raw.toString('utf8');
    for (const s of [sent, decodeURI(sent), encodeURI(sent)]) text = text.split(s).join('');
    return NEEDLES.filter((n) => text.includes(n));
};
test('доступ к играм: у каждой строки списка прав есть область; маршрут без неё и маршрут с id игры без области человеку закрыт или не проходит проверку', async (t) => {
    const fx = await accessSetup(t);
    const nora = await fx.person('Nora', [OPEN]);
    for (const [, re, scope] of access.USER_ROUTES) {
        assert.ok(scope && ['none', 'list', 'marks', 'one'].includes(scope.kind), `у строки ${re} нет области`);
        if (scope.kind === 'one') assert.strictEqual(typeof scope.ids, 'function', String(re));
    }
    // Маршрут, добавленный в список без области, отвечает как отсутствующий — 403, а не пропускает
    access.USER_ROUTES.push(['GET', /^\/zz-no-scope$/]);
    try {
        assert.strictEqual(access.userMay('GET', '/zz-no-scope'), false);
        const res = await call('GET', '/api/zz-no-scope', nora.as);
        assert.deepStrictEqual([res.status, res.data?.reason], [403, 'owner-only']);
    } finally { access.USER_ROUTES.pop(); }

    // Каждый настоящий маршрут, где в адресе игра (:id, :gameId), в списке с областью «игра», и область её находит. Исключение —
    // /avatars/:id: там id картинки человека, а не игры
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
        for (const r of gameRoutesOf(method)) {
            if (!/\/:(?:id|gameId)\b/.test(r.path) || r.path.startsWith('/api/avatars/') || r.path.startsWith('/api/account/blocks/')) continue;
            const p = withId(r.path, HID).replace(/^\/api/, '');
            const scope = access.scopeOf(method, p);
            assert.strictEqual(scope?.kind, 'one', `${method} ${r.path}: область не «игра»`);
            assert.ok(scope.ids({ method, path: p, query: {}, body: {} }).includes(HID), `${method} ${r.path}: область не нашла игру в адресе`);
        }
    }
});
test('серия: пишет только владелец, неверное имя не проходит; человек видит её только у своих игр', async (t) => {
    const fx = await accessSetup(t);
    const url = (id) => `/api/games/${id}/series`;
    assert.strictEqual((await call('POST', url('Nope_Game'), { json: { series: 'x' } })).status, 404);
    for (const series of ['x'.repeat(121), 'a\u0001b', 'a\nb', 5, null, '!!!']) {
        assert.strictEqual((await call('POST', url(OPEN), { json: { series } })).status, 400, String(series));
    }
    assert.strictEqual((await call('POST', url(HID), { json: { series: 'Zqx Canary Saga' } })).status, 200);
    const done = await call('POST', url(OPEN), { json: { series: '  Open Saga ' } });
    assert.deepStrictEqual([done.status, done.data.series], [200, 'Open Saga']);
    const byId = (list, id) => list.find((g) => g.id === id);
    assert.strictEqual(byId((await call('GET', '/api/games')).data, OPEN).series, 'Open Saga');

    const nora = await fx.person('Nora', [OPEN]);
    const asNora = (method, p, opts) => call(method, p, { ...opts, ...nora.as });
    assert.strictEqual((await asNora('POST', url(OPEN), { json: { series: 'none' } })).status, 403);
    assert.strictEqual((await asNora('POST', url(HID), { json: { series: 'none' } })).status, 403);
    const seen = await asNora('GET', '/api/games');
    assert.strictEqual(byId(seen.data, OPEN).series, 'hidden 1', 'имя, которого нет в названиях его игр, человеку не приходит');
    assert.ok(!seen.raw.toString('utf8').includes('Open Saga'));
    assert.ok(!seen.raw.toString('utf8').includes('Zqx Canary Saga'), 'серия скрытой игры не приходит');
    assert.strictEqual((await dbService.get().get('SELECT series FROM games WHERE id = ?', [OPEN])).series, 'Open Saga');

    // Владелец добавил открытую игру в серию из окна закрытой: имя — основа названия закрытой
    await call('POST', url(OPEN), { json: { series: 'Zqx Canary' } });
    const leak = await asNora('GET', '/api/games');
    assert.strictEqual(byId(leak.data, OPEN).series, 'hidden 1');
    assert.ok(!leak.raw.toString('utf8').includes('Zqx Canary'), 'основа названия закрытой игры не приходит');
    assert.strictEqual(byId((await call('GET', '/api/games')).data, OPEN).series, 'Zqx Canary', 'у владельца имя настоящее');
    // Имя — начало названия его же игры: ничего не выдаёт, и часть серии сходится с остальными по названию
    const shown = byId(leak.data, OPEN).displayTitle;
    await call('POST', url(OPEN), { json: { series: shown } });
    assert.strictEqual(byId((await asNora('GET', '/api/games')).data, OPEN).series, shown);
    await call('POST', url(OPEN), { json: { series: 'Open Saga' } });

    // Правка названия серию не трогает: она в своём столбце; удаление с возвратом из корзины её приносит обратно
    const del = await call('DELETE', `/api/games/${OPEN}`);
    assert.strictEqual((await call('POST', `/api/games/trash/${del.data.trashKey}/restore`)).status, 200);
    assert.strictEqual(byId((await call('GET', '/api/games')).data, OPEN).series, 'Open Saga');
});
test('доступ к играм: канарейка — ограниченный человек не получает ни следа закрытой игры ни от одного GET из настоящего списка маршрутов', async (t) => {
    const fx = await accessSetup(t);
    const routes = gameRoutesOf('GET');
    assert.ok(routes.length > 40, `GET-маршрутов человеку: ${routes.length}`);
    const passes = [
        ['игра в адресе — закрытая', (r) => withId(r.path, HID)],
        ['игра в адресе — открытая, закрытая названа в запросе', (r) => `${withId(r.path, OPEN)}?${QUERY}&game=${HID}&id=${HID}`],
        ['игра в адресе — открытая, запрос про библиотеку', (r) => `${withId(r.path, OPEN)}?${QUERY}`],
    ];
    const found = new Map();
    // У каждого прохода свой человек: запросы к внешним каталогам одного человека ограничены 20 в минуту
    for (const [i, [name, url]] of passes.entries()) {
        const lena = await fx.person(`Lena${i}`, [OPEN]);
        for (const r of routes) {
            const sent = url(r);
            const res = await call('GET', sent, lena.as);
            const hit = needlesIn(res, sent);
            assert.deepStrictEqual(hit, [], `${name}: GET ${r.path} → ${res.status} выдал ${hit}`);
            found.set(`${name}|${r.path}`, res.status);
        }
    }
    // Проверка проверки: владельцу те же запросы дают все приметы. Иначе «ничего не нашли» могло бы значить «ничего не искали»
    const seen = new Set();
    for (const r of routes) for (const sent of [withId(r.path, HID), `${withId(r.path, OPEN)}?${QUERY}`]) {
        for (const n of needlesIn(await call('GET', sent), sent)) seen.add(n);
    }
    assert.deepStrictEqual([...seen].sort(), [...NEEDLES].sort(), 'владелец видит все приметы, значит, обход их находит');
    assert.ok([...found.values()].some((s) => s === 200), 'часть маршрутов отвечает по делу, а не только отказом');
});
test('доступ к играм: tagged и faved в ответе меню — только про открытые человеку игры и его сердечки', async (t) => {
    const fx = await accessSetup(t);
    const lena = await fx.person('Lena', [OPEN]);
    const menu = async (who) => {
        const { tagged, faved } = (await call('GET', '/api/pictures/status?peek=1&tagged=1', who)).data;
        return { tagged, faved };
    };
    const tagFile = (id) => fs.writeFileSync(path.join(root, '_media', id, 'gallery-tags.json'), '{}');
    // Разобрана и отмечена только закрытая: у человека пусто, а владелец свою закрытую игру видит; сердечки у каждого свои
    tagFile(HID);
    await fx.db.run("INSERT INTO user_gallery_favorites (user_id, game_id, file, kind, at) VALUES (?, ?, 'img/pictures/zqx.png', 'cg', 1)", [lena.id, HID]);
    assert.deepStrictEqual(await menu(lena.as), { tagged: false, faved: false });
    assert.deepStrictEqual(await menu(), { tagged: true, faved: false });
    await fx.db.run("INSERT INTO gallery_favorites (game_id, file, kind, at) VALUES (?, 'img/pictures/zqx.png', 'cg', 1)", [HID]);
    t.after(() => fx.db.run('DELETE FROM gallery_favorites WHERE game_id = ?', [HID]));
    assert.deepStrictEqual(await menu(), { tagged: true, faved: true });
    assert.deepStrictEqual(await menu(lena.as), { tagged: false, faved: false });
    // Своё в открытой игре — да
    tagFile(OPEN);
    await fx.db.run("INSERT INTO user_gallery_favorites (user_id, game_id, file, kind, at) VALUES (?, ?, 'img/pictures/open.png', 'cg', 1)", [lena.id, OPEN]);
    assert.deepStrictEqual(await menu(lena.as), { tagged: true, faved: true });
});
test('доступ к играм: человек с ограниченным набором получает те же ответы, есть закрытая игра в библиотеке или нет её совсем', async (t) => {
    const fx = await accessSetup(t);
    const routes = gameRoutesOf('GET');
    const url = (r) => `${withId(r.path, OPEN)}?${QUERY}`;
    const take = async (who) => {
        const out = new Map();
        for (const r of routes) {
            const res = await call('GET', url(r), who.as);
            out.set(`GET ${r.path}`, [res.status, res.raw.toString('utf8')]);
        }
        return out;
    };
    // Прогрев: сборка галерей, кэши, первые ответы — отдельным человеком, чтобы не занять лимит каталогов у проверяемого
    await take(await fx.person('Warm', [OPEN]));
    const lena = await fx.person('Lena', [OPEN]);
    // Личное человека, чтобы ответы были не пустыми: заметка и список открытой игры, закладка
    await fx.db.run("INSERT INTO user_games (user_id, game_id, notes, lists, at) VALUES (?, ?, 'mine', '[\"mine\"]', 1)", [lena.id, OPEN]);
    await fx.db.run("INSERT INTO user_gallery_favorites (user_id, game_id, file, kind, at) VALUES (?, ?, 'img/pictures/open.png', 'cg', 1)", [lena.id, OPEN]);
    await redisClient.del('api:games:list');
    const present = await take(lena);
    assert.ok([...present.values()].some(([status, body]) => status === 200 && body.length > 20), 'ответы не пустые');
    const games = JSON.parse(present.get('GET /api/games/')[1]);
    assert.deepStrictEqual(games.map((g) => [g.id, g.number]), [[OPEN, 1]], 'в списке только открытая, и номер — место среди видимых, а не среди всех');

    // Закрытой игры нет совсем: ни строки, ни папки, ни галереи
    await fx.gallery.forget(HID);
    await fx.db.run('DELETE FROM games WHERE id = ?', [HID]);
    fs.rmSync(path.join(root, HID), { recursive: true, force: true });
    fs.rmSync(path.join(root, '_media', HID), { recursive: true, force: true });
    await redisClient.flushDb();
    const absent = await take(lena);
    const differ = [...present.keys()].filter((k) => JSON.stringify(present.get(k)) !== JSON.stringify(absent.get(k)));
    assert.deepStrictEqual(differ, [], `ответы разошлись: ${differ.map((k) => `${k}\n  было ${present.get(k)[1].slice(0, 200)}\n  стало ${absent.get(k)[1].slice(0, 200)}`).join('\n')}`);
});
test('доступ к играм: каждый маршрут с игрой в запросе отвечает про закрытую и про несуществующую одинаково — 404, в любой записи id', async (t) => {
    const fx = await accessSetup(t);
    const lena = await fx.person('Lena', [OPEN]);
    const asked = async (method, urlOf, body) => {
        const real = await call(method, urlOf(HID), { ...lena.as, ...(body ? { json: body(HID) } : {}) });
        const none = await call(method, urlOf(NOPE), { ...lena.as, ...(body ? { json: body(NOPE) } : {}) });
        assert.strictEqual(real.status, 404, `${method} ${urlOf(HID)}`);
        assert.deepStrictEqual([real.status, real.raw.toString()], [none.status, none.raw.toString()], `${method} ${urlOf('ID')}: закрытая отличается от несуществующей`);
        assert.deepStrictEqual(needlesIn(real, urlOf(HID)), []);
    };
    // Все маршруты из настоящего списка, где игра в адресе, всеми методами, которые человеку разрешены
    let count = 0;
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
        for (const r of gameRoutesOf(method)) {
            if (!/\/:(?:id|gameId)\b/.test(r.path) || r.path.startsWith('/api/avatars/')) continue;
            await asked(method, (id) => withId(r.path, id), method === 'GET' ? null : () => ({}));
            count++;
        }
    }
    assert.ok(count > 25, `маршрутов с игрой в адресе: ${count}`);
    // Записи id: %-коды, лишний «/», HEAD, регистр служебных слов /saves, одинаковый ответ на трёх путях сейвов
    const cases = [
        ['GET', (id) => `/api/gallery/${[...id].map((c, i) => (i % 2 ? `%${c.charCodeAt(0).toString(16)}` : c)).join('')}`],
        ['GET', (id) => `/api/gallery/${id}/`],
        ['HEAD', (id) => `/api/gallery/${id}/thumb?f=x.png`],
        ['GET', (id) => `/api/saves/EXPORT/${id}`],
        ['GET', (id) => `/api/saves/History/${id}`],
        ['POST', (id) => `/api/saves/import/${id}`],
        ['POST', (id) => `/api/saves/history/${id}/restore`],
        ['GET', (id) => `/api/saves/${id}`],
        ['GET', (id) => `/api/scenes?game=${id}`],
        ['GET', (id) => `/api/scenes?game[]=${id}`],
        ['GET', (id) => `/api/scenes?game=${OPEN}&game=${id}`],
        ['GET', (id) => `/api/scenes?game=${OPEN}&game[]=${id}`],
        ['GET', (id) => `/api/lines/search?q=zqx+canary&game[]=${id}`],
        ['GET', (id) => `/api/pictures/similar?game[]=${id}&f=x.png`],
        ['GET', (id) => `/api/pictures/similar?game=${id}&f=x.png`],
        ['GET', (id) => `/api/favorites?game[]=${id}`],
        ['GET', (id) => `/api/favorites?game=${id}`],
        ['DELETE', (id) => `/api/favorites?game=${id}&f=x.png`],
        ['DELETE', (id) => `/api/favorites?game[]=${id}&f=x.png`],
    ];
    for (const [method, urlOf] of cases) await asked(method, urlOf);
    await asked('PUT', () => '/api/favorites', (id) => ({ game: id, file: 'x.png' }));
    await asked('PUT', () => '/api/favorites', (id) => ({ game: [id], file: 'x.png' }));
    // Открытая игра теми же записями проходит замок: проверка не отказывает всем подряд
    for (const url of [`/api/gallery/Open%5FGame`, `/api/gallery/${OPEN}/`, `/api/scenes?game=${OPEN}`, `/api/favorites?game[]=${OPEN}`, `/api/saves/${OPEN}`]) {
        assert.strictEqual((await call('GET', url, lena.as)).status, 200, url);
    }
    // Без игры в запросе замок пропускает: «game=» пустой — то же, что не задан
    assert.strictEqual((await call('GET', '/api/scenes?game=', lena.as)).status, 200);
});
test('доступ к играм: подделанный сейв закрытой игры не раскрывает названий её карт, и импорт ничего не создаёт', async (t) => {
    const fx = await accessSetup(t);
    const lena = await fx.person('Lena', [OPEN, HID]);
    const mine = path.join(root, '_saves', '.people', lena.id, HID);
    fs.mkdirSync(mine, { recursive: true });
    fs.writeFileSync(path.join(mine, 'RPG%20File1.json'), slotValue(60, 1).replace('"_mapId":0', '"_mapId":1'));
    const history = () => call('GET', `/api/saves/history/${HID}`, lena.as);
    assert.match((await history()).raw.toString(), /Zqx Map Needle/, 'пока игра открыта, название карты видно: проверка не пустая');
    await gameAccess.replace(lena.id, { limited: true, games: [OPEN] });
    const closed = await history();
    assert.strictEqual(closed.status, 404);
    assert.ok(!closed.raw.toString().includes('Zqx Map Needle'));
    const before = fs.readdirSync(path.join(root, '_saves', '.people', lena.id)).sort();
    for (const id of [HID, NOPE]) {
        const res = await call('POST', `/api/saves/import/${id}`, { ...lena.as, raw: Buffer.from('PK forged'), headers: { ...lena.as.headers, 'content-type': 'multipart/form-data; boundary=x' } });
        assert.strictEqual(res.status, 404, `импорт в ${id}`);
    }
    assert.deepStrictEqual(fs.readdirSync(path.join(root, '_saves', '.people', lena.id)).sort(), before, 'ни папки, ни файла не появилось');
    assert.ok(!fs.existsSync(path.join(root, '_saves', '.people', lena.id, NOPE)));
});
test('дни игры: у каждого свои, закрытых игр и дней только с ними нет, окно 371 день, today с сервера', async (t) => {
    const fx = await accessSetup(t);
    const dayBack = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    t.after(() => fx.db.run('DELETE FROM play_days'));
    await fx.db.run('DELETE FROM play_days');
    assert.deepStrictEqual((await call('GET', '/api/play-days')).data, { days: [], since: null, today: dayBack(0) });

    const nora = await fx.person('Nora', [OPEN]);
    const lena = await fx.person('Lena');
    const add = (user, game, day, seconds) => fx.db.run('INSERT INTO play_days (user_id, game_id, day, seconds) VALUES (?, ?, ?, ?)', [user, game, day, seconds]);
    await add('owner', OPEN, dayBack(1), 100);
    await add('owner', HID, dayBack(1), 900);
    await add('owner', OPEN, dayBack(370), 10);
    await add('owner', OPEN, dayBack(371), 20);
    await add(nora.id, HID, dayBack(400), 50);
    await add(nora.id, HID, dayBack(2), 50);
    await add(nora.id, OPEN, dayBack(1), 70);
    await add(nora.id, OPEN, dayBack(3), 0);
    await add(lena.id, HID, dayBack(5), 30);

    const owner = (await call('GET', '/api/play-days')).data;
    assert.deepStrictEqual(owner.days, [
        { day: dayBack(370), games: [{ id: OPEN, seconds: 10 }] },
        { day: dayBack(1), games: [{ id: HID, seconds: 900 }, { id: OPEN, seconds: 100 }] },
    ], 'день 371 назад за окном, в дне больше наигранное выше');
    assert.strictEqual(owner.since, dayBack(371), 'since — самая ранняя строка вообще, и за окном тоже');

    // Игра в корзине: её дней нет, ни в списке, ни в since; вернули — вернулись
    await add('owner', 'Zqx_Trashed_Game', dayBack(380), 500);
    await add('owner', 'Zqx_Trashed_Game', dayBack(4), 500);
    const noTrash = (await call('GET', '/api/play-days')).data;
    assert.ok(!noTrash.days.some((d) => d.day === dayBack(4)), 'день только с игрой не из списка не отдаётся');
    assert.strictEqual(noTrash.since, dayBack(371));
    await fx.db.run("DELETE FROM play_days WHERE game_id = 'Zqx_Trashed_Game'");

    const limited = await call('GET', '/api/play-days', nora.as);
    assert.strictEqual(limited.status, 200);
    assert.deepStrictEqual(limited.data, { days: [{ day: dayBack(1), games: [{ id: OPEN, seconds: 70 }] }], since: dayBack(1), today: dayBack(0) }, 'день только с закрытой игрой не отдаётся, since её не выдаёт');
    assert.ok(!limited.raw.toString().includes(HID));
    assert.deepStrictEqual((await call('GET', '/api/play-days', lena.as)).data.days, [{ day: dayBack(5), games: [{ id: HID, seconds: 30 }] }], 'человек со всеми играми видит только свои строки');
});
test('доступ к играм: адрес картинок библиотеки отдаёт закрытую игру не по любому пути — и обложку, и миниатюру, и «..»; открытая и владелец без изменений', async (t) => {
    const fx = await accessSetup(t);
    fs.mkdirSync(path.join(root, '_old', HID, '2026-01-01'), { recursive: true });
    fs.writeFileSync(path.join(root, '_old', HID, '2026-01-01', 'a.png'), PNG);
    fs.mkdirSync(path.join(root, '_trash', `1700000000000-${HID}`, 'game'), { recursive: true });
    fs.writeFileSync(path.join(root, '_trash', `1700000000000-${HID}`, 'game', 'a.png'), PNG);
    const lena = await fx.person('Lena', [OPEN]);
    // Страница Express «Cannot GET /путь» повторяет адрес: имя игры в ней — не утечка и не отличие
    const answer = async (who, p, id = '') => {
        const res = await call('GET', p, who);
        return [res.status, res.raw.toString('latin1').split(id || '\0').join('<id>'), (res.headers.location || '').split(id || '\0').join('<id>')];
    };
    const paths = (id) => [
        `/${id}/www/img/pictures/zqxsecret.png`, `/${id}/cover.jpg`, `/x/../${id}/cover.jpg`, `/${id}/%2e%2e/${id}/cover.jpg`, `/_media/${id}/cover-0123456789.png`,
        `/_media/${id}/cover-0123456789.png?w=360`, `/${id}/cover.jpg?w=720`, `/_media/x/../${id}/cover-0123456789.png`, `/_old/${id}/2026-01-01/a.png`,
        `/_trash/1700000000000-${id}/game/a.png`, `/${id}`, `/${id}/`, `/${id}/www/index.html`,
    ];
    for (const [i, p] of paths(HID).entries()) {
        const real = await answer(lena.as, p, HID);
        const none = await answer(lena.as, paths(NOPE)[i], NOPE);
        assert.deepStrictEqual(real, none, `${p}: закрытая отвечает не так, как несуществующая`);
        assert.ok(!real[1].startsWith('\x89PNG') && !real[2], `${p}: файл или переход`);
        // Проверка проверки: владелец по тем же путям получает файл или переход
        const owner = await answer({}, p);
        assert.ok(owner[0] === 200 || owner[2], `владелец: ${p} → ${owner[0]}`);
    }
    assert.ok((await answer({}, `/${HID}`))[2].startsWith('/?play='), 'владельцу переход в библиотеку, как раньше');
    // Открытая игра человеку отдаётся, в том числе уменьшенной и через «..» внутри своей папки
    for (const p of [`/${OPEN}/cover.jpg`, `/_media/${OPEN}/cover-0123456789.png`, `/_media/${OPEN}/cover-0123456789.png?w=360`, `/${OPEN}/www/../cover.jpg`]) {
        assert.strictEqual((await call('GET', p, lena.as)).status, 200, p);
    }
    assert.strictEqual((await answer(lena.as, `/${OPEN}`))[2], `/?play=${OPEN}`, 'переход в библиотеку на открытую игру остался');
    // Человек со всеми играми — как раньше
    const max = await fx.person('Max');
    assert.strictEqual((await call('GET', `/${HID}/cover.jpg`, max.as)).status, 200);
});
test('доступ к играм: GAME_ISOLATION=off — закрытая игра не отдаётся и страницей игры, и картинкой; открытая и владелец без изменений', { timeout: 60000 }, async (t) => {
    const { execFileSync } = require('child_process');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-isolation-off-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const script = `
        console.log = console.error;
        const fs = require('fs'); const path = require('path'); const http = require('http');
        const { app } = require('./server.js');
        const db = require('./src/db/database.js');
        const sessions = require('./src/utils/sessions.js');
        (async () => {
            const root = process.env.GAMES_DIR;
            await db.init(root);
            const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
            for (const id of ['Open_Game', 'Zqx_Hidden_Canary']) {
                fs.mkdirSync(path.join(root, id, 'www', 'img'), { recursive: true });
                fs.writeFileSync(path.join(root, id, 'www', 'index.html'), '<html><body><title>' + id + '</title></body></html>');
                fs.writeFileSync(path.join(root, id, 'www', 'img', 'a.png'), PNG);
                fs.writeFileSync(path.join(root, id, 'cover.jpg'), PNG);
                fs.mkdirSync(path.join(root, '_media', id), { recursive: true });
                fs.writeFileSync(path.join(root, '_media', id, 'cover-0123456789.png'), PNG);
            }
            await db.get().run("INSERT INTO users (id, name, pass_hash) VALUES ('ulena0000000000a', 'Lena', 'x')");
            await db.get().run("UPDATE users SET games_limited = 1 WHERE id = 'ulena0000000000a'");
            await db.get().run("INSERT INTO user_game_access (user_id, game_id) VALUES ('ulena0000000000a', 'Open_Game')");
            const lena = await sessions.create('ulena0000000000a');
            const owner = await sessions.create('owner');
            const srv = app.listen(0, '127.0.0.1');
            await new Promise((r) => srv.once('listening', r));
            const get = (token, p) => new Promise((resolve, reject) => {
                http.get({ host: '127.0.0.1', port: srv.address().port, path: p, headers: { cookie: (process.env.AUTH_COOKIE_NAME || 'auth_token') + '=' + token } }, (res) => {
                    const chunks = []; res.on('data', (c) => chunks.push(c));
                    res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('latin1'), location: res.headers.location || '' }));
                }).on('error', reject);
            });
            const paths = (id) => ['/' + id + '/www/index.html', '/' + id + '/www/img/a.png', '/' + id + '/cover.jpg', '/_media/' + id + '/cover-0123456789.png', '/x/../' + id + '/www/index.html', '/' + id];
            const out = {};
            for (const [name, token] of [['lena', lena.token], ['owner', owner.token]]) {
                out[name] = {};
                for (const id of ['Open_Game', 'Zqx_Hidden_Canary', 'Nope_Game_Zz']) out[name][id] = await Promise.all(paths(id).map((p) => get(token, p)));
            }
            process.stdout.write(JSON.stringify(out));
            process.exit(0);
        })().catch((e) => { console.error(e); process.exit(1); });
    `;
    const out = JSON.parse(execFileSync(process.execPath, ['-e', script], {
        cwd: __dirname, encoding: 'utf8', timeout: 50000, stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, GAMES_DIR: dir, GAME_ISOLATION: 'off', REDIS_URL: 'memory', OFFLINE: '1', GALLERY_VISION: '0' },
    }));
    const hidden = out.lena.Zqx_Hidden_Canary;
    const none = out.lena.Nope_Game_Zz;
    // Страница Express «Cannot GET /путь» повторяет адрес: имя игры в ней — не отличие
    const plain = (answer, id) => JSON.parse(JSON.stringify(answer).split(id).join('<id>'));
    hidden.forEach((answer, i) => {
        assert.deepStrictEqual(plain(answer, 'Zqx_Hidden_Canary'), plain(none[i], 'Nope_Game_Zz'), `путь ${i}: закрытая игра отвечает не так, как несуществующая`);
        assert.ok(!answer.body.includes('<title>Zqx_Hidden_Canary') && !answer.body.startsWith('\x89PNG') && !answer.location, `путь ${i}`);
    });
    assert.ok(out.lena.Open_Game[0].body.includes('window.__RPG'), 'открытая игра запускается: страница с нашей вставкой');
    assert.ok(out.lena.Open_Game[1].body.startsWith('\x89PNG'));
    // Проверка проверки: владельцу та же закрытая игра отдаётся и страницей, и картинкой
    assert.ok(out.owner.Zqx_Hidden_Canary[0].body.includes('window.__RPG') && out.owner.Zqx_Hidden_Canary[1].body.startsWith('\x89PNG'));
});
// Сервер игр: тот же, что собирает server.js, на свободном порту
async function gamePortSetup(t) {
    const { createGameApp } = require('./src/routes/play.js');
    const sessions = require('./src/utils/sessions.js');
    const personStores = require('./src/utils/personStores.js');
    const { gameHooks } = require('./src/utils/saveprogress.js');
    const server = createGameApp({
        secret: () => dbService.getSessionToken(), sessions: { find: sessions.findById, legacyOpen: () => dbService.legacyOpen() },
        store: personStores.owner.saves, marks: personStores.owner.marks, journal: personStores.owner.journal,
        storesFor: (userId) => personStores.storesFor({ id: userId }), publicDir: path.join(__dirname, 'public'),
        mayOpen: (userId, id) => gameAccess.may({ id: userId }, id),
        ...gameHooks,
    }).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const prevLegacy = dbService.legacyUntil;
    dbService.legacyUntil = 0;
    t.after(() => { server.close(); dbService.legacyUntil = prevLegacy; });
    const send = (method, url, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: server.address().port, path: url, method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers } }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
        });
        req.on('error', reject);
        req.end(body && JSON.stringify(body));
    });
    return { send };
}
test('доступ к играм: сервер игр — ключ человека проверяется на каждом файле, закрытая игра не открывается ни ключом, ни входом; вернули — открылась', async (t) => {
    const fx = await accessSetup(t);
    const { send } = await gamePortSetup(t);
    const { gameKey, revOf } = require('./src/routes/play.js');
    const crypto = require('crypto');
    const lena = await fx.person('Lena', [OPEN, HID]);
    const max = await fx.person('Max');
    const play = async (who, id) => (await call('POST', `/api/play/${id}`, who ? who.as : {})).data;
    const urls = (p) => ({
        file: `${p.path}www/data/System.json`, ready: p.check, tl: `${p.path}www/mimikin-tl.json`, maps: `${p.path}www/data/mimikin-maps.json`,
        page: `${p.path}www/index.html?s=${p.session}`,
    });
    const open = async (p) => {
        const u = urls(p);
        const codes = [(await send('GET', u.file)).status, (await send('GET', u.ready)).status, (await send('GET', u.page)).status];
        return codes;
    };
    const lenaOpen = await play(lena, OPEN);
    const lenaHid = await play(lena, HID);
    assert.match(lenaOpen.path, new RegExp(`^/g/u[0-9a-f]{16}[0-9a-f]{32}/${OPEN}/$`), 'ключ человека: его id и подпись');
    assert.deepStrictEqual(await open(lenaOpen), [200, 200, 200]);
    assert.deepStrictEqual(await open(lenaHid), [200, 200, 200]);

    // Закрыли HID: тот же адрес, что работал, отвечает 403 на следующем же запросе, с кукой и без неё, всеми путями
    await call('PUT', `/api/users/${lena.id}/games`, { json: { limited: true, games: [OPEN] } });
    const gone = urls(lenaHid);
    for (const [name, url] of Object.entries({ file: gone.file, ready: gone.ready, tl: gone.tl, maps: gone.maps, page: gone.page })) {
        for (const headers of [{}, { cookie: `${COOKIE}=${lena.cookie}` }]) {
            assert.strictEqual((await send('GET', url, { headers })).status, 403, `${name}${headers.cookie ? ' с кукой' : ''}`);
        }
    }
    const sess = lenaHid.session;
    for (const [method, url, body] of [
        ['GET', `/saves/${sess}/${HID}`], ['POST', `/saves/${sess}/${HID}/${encodeURIComponent('RPG File1')}`, { value: slotValue(1, 1), updatedAt: 5 }],
        ['GET', `/marks/${sess}/${HID}`], ['POST', `/journal/${sess}/${HID}`, { kind: 'scene', label: 'x' }], ['POST', `/errors/${sess}/${HID}`, { message: 'x' }],
    ]) assert.strictEqual((await send(method, url, { body })).status, 403, `${method} ${url}`);
    assert.ok(!fs.existsSync(path.join(root, '_saves', '.people', lena.id, HID)), 'в закрытую игру ничего не записалось');
    // Открытая у неё по-прежнему работает тем же ключом
    assert.deepStrictEqual(await open(lenaOpen), [200, 200, 200]);

    // Ключ привязан к человеку и к игре: чужой uid, чужая игра, ключ владельца до смены строки подписи
    const maxHid = await play(max, HID);
    assert.deepStrictEqual(await open(maxHid), [200, 200, 200], 'человеку «со всеми играми» закрытое для другого открыто');
    const keyOf = (p) => p.path.split('/')[2];
    assert.strictEqual((await send('GET', `/g/${keyOf(lenaOpen)}/${HID}/www/data/System.json`)).status, 403, 'ключ человека к игре A не открывает игру B, даже открытую ему');
    const forged = lenaOpen.path.replace(keyOf(lenaOpen), lena.id.slice(0, 17) + keyOf(maxHid).slice(17));
    assert.strictEqual((await send('GET', `${forged}www/data/System.json`)).status, 403, 'подпись одного человека с id другого');
    assert.strictEqual((await send('GET', `/g/${keyOf(maxHid).replace(/^u[0-9a-f]{16}/, lena.id)}/${HID}/www/data/System.json`)).status, 403);
    const rev = await revOf(OPEN);
    const old = crypto.createHmac('sha256', String(dbService.getSessionToken())).update(`play\n${OPEN}\n${rev}`).digest('hex').slice(0, 32);
    assert.strictEqual((await send('GET', `/g/${old}/${OPEN}/www/data/System.json`)).status, 403, 'общий ключ прежней версии больше не годится');
    assert.strictEqual((await send('GET', `/ready/${old}/${OPEN}`)).status, 403);
    const now = await play(null, OPEN);
    assert.strictEqual(keyOf(now), gameKey(dbService.getSessionToken(), OPEN, rev), 'у владельца формат один, ключ по-новому');
    assert.strictEqual(keyOf(now), keyOf(await play(null, OPEN)), 'и адрес владельца стабилен от запуска к запуску');
    assert.match(keyOf(now), /^[0-9a-f]{32}$/);
    assert.deepStrictEqual(await open(now), [200, 200, 200]);

    // Вернули — тот же адрес снова рабочий; «все игры» открывает всё, закрытое при этом не стирается
    await call('PUT', `/api/users/${lena.id}/games`, { json: { limited: true, games: [OPEN, HID] } });
    assert.deepStrictEqual(await open(lenaHid), [200, 200, 200], 'после возврата тот же адрес работает');
    await call('PUT', `/api/users/${lena.id}/games`, { json: { limited: true, games: [] } });
    assert.deepStrictEqual(await open(lenaOpen), [403, 403, 403]);
    await call('PUT', `/api/users/${lena.id}/games`, { json: { limited: false, games: [] } });
    assert.deepStrictEqual(await open(lenaOpen), [200, 200, 200], '«все игры»');
    // Закрыли человека совсем — ключ, выданный раньше, тоже не открывает
    await fx.db.run("UPDATE users SET state = 'locked' WHERE id = ?", [lena.id]);
    assert.strictEqual((await send('GET', urls(lenaOpen).file)).status, 403);
});
test('доступ к играм: владелец — ответы побайтно те же с ограниченными людьми и без них; запись по ключу владельца работает', async (t) => {
    const fx = await accessSetup(t);
    const { send } = await gamePortSetup(t);
    // /me и ему подобные игр не касаются, а «shared» в нём меняется с первым же человеком
    // «Для других» — про людей: список тех, кого можно заблокировать, растёт с каждым новым человеком
    const routes = gameRoutesOf('GET').filter((r) => r.path !== '/api/account/others' && access.scopeOf('GET', r.path.replace(/^\/api/, '').replace(/:[A-Za-z]+/g, 'x')).kind !== 'none');
    const url = (r) => `${withId(r.path, OPEN)}?${QUERY}`;
    const take = async () => {
        const out = new Map();
        for (const r of routes) {
            const res = await call('GET', url(r));
            out.set(r.path, [res.status, res.raw.toString('utf8')]);
        }
        return out;
    };
    await take();
    const first = await take();
    const second = await take();
    const steady = [...first.keys()].filter((k) => JSON.stringify(first.get(k)) === JSON.stringify(second.get(k)));
    assert.ok(steady.length > 40, `устойчивых ответов: ${steady.length}`);
    await fx.person('Lena', [OPEN]);
    await fx.person('Max');
    await fx.person('Nobody', []);
    const after = await take();
    // «Друзья в этой игре» предлагает «Показывать мой прогресс», когда появился кто-то ещё, кому игра открыта (offer) — это про людей, не про их ограничения
    const differ = steady.filter((k) => k !== '/api/journal/:id/friends' && JSON.stringify(first.get(k)) !== JSON.stringify(after.get(k)));
    assert.deepStrictEqual(differ, [], 'ответы владельца изменились из-за людей с ограничениями');
    // Запись владельца по ключу сессии
    const play = (await call('POST', `/api/play/${HID}`)).data;
    const slot = encodeURIComponent('RPG File1');
    t.after(() => fs.rmSync(path.join(root, '_saves', HID), { recursive: true, force: true }));
    assert.strictEqual((await send('POST', `/saves/${play.session}/${HID}/${slot}`, { body: { value: slotValue(1, 1), updatedAt: 5 } })).status, 200);
    assert.strictEqual((await send('GET', `/saves/${play.session}/${HID}`)).status, 200);
});
test('доступ к играм: отметка game в карточках каталога itch.io и списке желаний есть у открытых и у владельца, у закрытых нет', async (t) => {
    const fx = await accessSetup(t);
    const lena = await fx.person('Lena', [OPEN]);
    const max = await fx.person('Max');
    const OPEN_URL = 'https://openstudio.itch.io/open-game';
    const HID_URL = 'https://zqxstudio.itch.io/zqxthread';
    await fx.db.run('UPDATE games SET link = ? WHERE id = ?', [OPEN_URL, OPEN]);
    // Лента itch.io подменена: в сеть тест не ходит. Кэш ленты — в Redis, его на время теста чистим
    const feed = [OPEN_URL, HID_URL].map((url, n) => `<item><link>${url}</link><plainTitle>Card ${n + 1}</plainTitle><title>Card ${n + 1} [Free]</title><price>0</price></item>`).join('');
    t.mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, text: async () => `<rss><channel>${feed}</channel></rss>` }));
    for (const key of await redisClient.keys('itch:feed:*')) await redisClient.del(key);
    t.after(async () => { for (const key of await redisClient.keys('itch:feed:*')) await redisClient.del(key); });
    const marks = (res) => (res.data?.items || []).map((x) => x.game?.id || null);
    assert.deepStrictEqual(marks(await call('GET', '/api/itch/latest')), [OPEN, HID], 'владелец');
    assert.deepStrictEqual(marks(await call('GET', '/api/itch/latest', max.as)), [OPEN, HID], 'все игры');
    assert.deepStrictEqual(marks(await call('GET', '/api/itch/latest', lena.as)), [OPEN, null], 'ограниченный');
    // Список желаний: отметка настоящая, по ссылке игры
    for (const as of [lena.as, max.as]) await call('POST', '/api/wishlist', { ...as, json: { source: 'itch', url: HID_URL, title: 'Wish' } });
    const wish = async (as) => ((await call('GET', '/api/wishlist', as)).data?.items || []).map((x) => x.game?.id || null);
    assert.deepStrictEqual(await wish(max.as), [HID], 'пока доступ есть, отметка на месте: проверка не пустая');
    assert.deepStrictEqual(await wish(lena.as), [null], 'у ограниченного — карточка без отметки');
});
test('доступ к играм: закрыли и открыли снова — сейвы, моменты, путь, заметки, списки, избранное на месте как были, время не удвоилось', async (t) => {
    const fx = await accessSetup(t);
    const lena = await fx.person('Lena', [OPEN, HID]);
    const base = path.join(root, '_saves', '.people', lena.id);
    const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true }); fs.writeFileSync(path.join(base, rel), text); };
    put(`${HID}/RPG%20File1.json`, slotValue(60, 7).replace('"_mapId":0', '"_mapId":1'));
    put(`.marks/${HID}/spot.json`, '{"by":"lena"}');
    put(`.journal/${HID}/step.json`, '{"k":"scene"}');
    await fx.db.run("INSERT INTO user_games (user_id, game_id, playtime, rating, notes, lists, at) VALUES (?, ?, 777, 4, 'zqx note', '[\"zqxlist\"]', 1)", [lena.id, HID]);
    await fx.db.run("INSERT INTO user_gallery_favorites (user_id, game_id, file, kind, at) VALUES (?, ?, 'img/pictures/zqxsecret.png', 'cg', 1)", [lena.id, HID]);
    await redisClient.del('api:games:list');
    const tree = () => fs.readdirSync(base, { recursive: true }).sort().map((p) => (fs.statSync(path.join(base, p)).isFile() ? `${p}=${fs.readFileSync(path.join(base, p), 'utf8')}` : p)).join('\n');
    const rows = async () => JSON.stringify([
        await fx.db.all('SELECT * FROM user_games WHERE user_id = ? ORDER BY game_id', [lena.id]),
        await fx.db.all('SELECT * FROM user_gallery_favorites WHERE user_id = ? ORDER BY file', [lena.id]),
    ]);
    const view = async () => {
        const g = (await call('GET', '/api/games', lena.as)).data.find((x) => x.id === HID);
        const fav = (await call('GET', '/api/favorites', lena.as)).data;
        const hist = (await call('GET', `/api/saves/history/${HID}`, lena.as)).data;
        return JSON.stringify([g && [g.notes, g.lists, g.playtime, g.rating], fav.map((f) => f.file), hist?.slots?.map((s) => [s.key, s.current?.summary?.map])]);
    };
    const filesBefore = tree();
    const rowsBefore = await rows();
    const viewBefore = await view();
    assert.match(viewBefore, /zqx note/);
    assert.match(viewBefore, /Zqx Map Needle/);

    await call('PUT', `/api/users/${lena.id}/games`, { json: { limited: true, games: [OPEN] } });
    assert.strictEqual(await view(), '[null,[],null]', 'пока закрыто: ни игры, ни избранного, ни истории');
    for (const url of [`/api/saves/${HID}`, `/api/saves/export/${HID}`, `/api/marks/${HID}`, `/api/journal/${HID}`, `/api/gallery/${HID}`]) assert.strictEqual((await call('GET', url, lena.as)).status, 404, url);
    // Подборку переименовывают и в закрытых играх: вернут игру — список в ней уже новый
    assert.strictEqual((await call('POST', '/api/games/lists/change', { ...lena.as, json: { from: 'zqxlist', to: 'zqxlist2' } })).data.changed, 1);
    assert.strictEqual(tree(), filesBefore, 'файлы на диске те же');
    assert.strictEqual(JSON.parse(await rows())[0][0].lists, '["zqxlist2"]');

    await call('PUT', `/api/users/${lena.id}/games`, { json: { limited: true, games: [OPEN, HID] } });
    const back = await view();
    assert.strictEqual(back, viewBefore.replace('zqxlist', 'zqxlist2'), 'вернулось как было (подборка — под новым именем)');
    assert.strictEqual(tree(), filesBefore);
    assert.strictEqual(JSON.parse(await rows())[0][0].playtime, 777, 'время не удвоилось');
    void rowsBefore;
});
test('доступ к играм: новая игра ограниченному человеку не видна и не открыта, «всем играм» видна — без всякой выдачи', async (t) => {
    const fx = await accessSetup(t);
    const lena = await fx.person('Lena', [OPEN]);
    const max = await fx.person('Max');
    await fx.make('Zqx_New_Game', { file: 'new.png', title: 'Zqx New Title', developer: 'Zqx New Dev', tags: [], link: '', thread: 0, at: 5000 });
    await redisClient.del('api:games:list');
    const ids = async (who) => (await call('GET', '/api/games', who.as)).data.map((g) => g.id);
    assert.deepStrictEqual(await ids(lena), [OPEN]);
    assert.ok((await ids(max)).includes('Zqx_New_Game'));
    assert.ok((await ids({ as: {} })).includes('Zqx_New_Game'));
    for (const url of ['/api/gallery/Zqx_New_Game', '/api/saves/Zqx_New_Game', '/Zqx_New_Game/cover.jpg']) assert.strictEqual((await call('GET', url, lena.as)).status, 404, url);
    assert.strictEqual((await call('POST', '/api/play/Zqx_New_Game', lena.as)).status, 404);
    assert.strictEqual((await call('POST', '/api/play/Zqx_New_Game', max.as)).status, 200);
});
test('доступ к играм: PUT /users/:id/games — только владелец, проверка списка, ответ человека обновляется сразу; GET отдаёт флаг и список', async (t) => {
    const fx = await accessSetup(t);
    const lena = await fx.person('Lena');
    const url = `/api/users/${lena.id}/games`;
    assert.deepStrictEqual((await call('GET', url)).data, { limited: false, games: [] }, 'новый человек — все игры');
    assert.strictEqual((await call('GET', url, lena.as)).data.reason, 'owner-only');
    assert.strictEqual((await call('PUT', url, { ...lena.as, json: { limited: false, games: [] } })).data.reason, 'owner-only', 'сам себе доступ не расширит');
    for (const body of [{}, { limited: 1, games: [] }, { limited: true, games: 'x' }, { limited: true, games: [1] }, { limited: true, games: [OPEN, OPEN, 'Nope'] }]) {
        const res = await call('PUT', url, { json: body });
        assert.strictEqual(res.status, 400, JSON.stringify(body));
    }
    assert.strictEqual((await call('PUT', '/api/users/ughost000000000a/games', { json: { limited: true, games: [] } })).status, 404);
    assert.strictEqual((await call('GET', '/api/users/owner/games')).status, 404, 'у владельца ограничений нет');
    assert.deepStrictEqual((await call('GET', url)).data, { limited: false, games: [] }, 'отказы ничего не изменили');
    const seen = async () => (await call('GET', '/api/games', lena.as)).data.map((g) => g.id);
    assert.ok((await seen()).includes(HID) && (await seen()).includes(OPEN), 'пока ограничений нет, видно всё');
    assert.strictEqual((await call('PUT', url, { json: { limited: true, games: [OPEN, OPEN] } })).status, 200);
    assert.deepStrictEqual((await call('GET', url)).data, { limited: true, games: [OPEN] });
    assert.deepStrictEqual((await call('GET', '/api/games', lena.as)).data.map((g) => g.id), [OPEN], 'со следующего запроса, без кэша');
    assert.strictEqual((await call('PUT', url, { json: { limited: false, games: [OPEN] } })).status, 200);
    assert.ok((await seen()).includes(HID), 'снова все игры');
    assert.deepStrictEqual((await call('GET', url)).data, { limited: false, games: [OPEN] }, 'список хранится, пока флаг снят');
    // Игра в корзине (в games её нет): владелец не видит её в библиотеке и не шлёт, а доступ к ней сохранение не стирает
    await dbService.get().run("INSERT INTO user_game_access (user_id, game_id, at) VALUES (?, 'In_Trash_Game', 1)", [lena.id]);
    assert.strictEqual((await call('PUT', url, { json: { limited: true, games: [HID] } })).status, 200);
    assert.deepStrictEqual((await call('GET', url)).data, { limited: true, games: [HID, 'In_Trash_Game'].sort() }, 'OPEN снят, игра из корзины на месте');
});
test('доступ к играм: сокет ограниченного человека не слышит службы, а «список изменился» идёт без данных', async (t) => {
    const fx = await accessSetup(t);
    const lena = await fx.person('Lena', [OPEN]);
    const WebSocket = require('ws');
    const sockets = ioServer.listen(0, '127.0.0.1');
    await new Promise((r) => sockets.once('listening', r));
    t.after(() => { for (const s of io.sockets.sockets.values()) s.disconnect(true); sockets.close(); });
    const frames = [];
    const ws = new WebSocket(`ws://127.0.0.1:${sockets.address().port}/socket.io/?EIO=4&transport=websocket`, { headers: { cookie: `${COOKIE}=${lena.cookie}` } });
    await new Promise((resolve, reject) => {
        ws.on('error', reject);
        ws.on('message', (d) => {
            const text = d.toString();
            if (text.startsWith('0{')) ws.send('40');
            else if (text.startsWith('40')) resolve();
            else if (text === '2') ws.send('3');
            else if (text.startsWith('42')) frames.push(text);
        });
    });
    const settle = () => new Promise((r) => setTimeout(r, 300));
    const { getIo } = require('./src/utils/cache.js');
    await settle();
    frames.length = 0;
    getIo().emit('fullcheck', { game: HID });
    getIo().emit('scrape-progress', { left: 3, game: HID });
    getIo().emit('telegram-changed', { items: [HID] });
    await settle();
    assert.deepStrictEqual(frames, [], 'события служб идут комнате владельца');
    await call('PUT', `/api/users/${lena.id}/games`, { json: { limited: true, games: [] } });
    await settle();
    assert.deepStrictEqual([...new Set(frames)], ['42["library-changed"]'], 'человеку — только «список изменился», без полей');
});
test('копия и доступ к играм: у человека, который здесь есть, список не расширяется старой копией; новый получает флаг и строки из копии; копия без таблицы восстанавливается', async (t) => {
    const fx = await accessSetup(t);
    const { restoreBackup } = require('./src/routes/backup.js');
    const { trash } = require('./src/routes/games.js');
    const lena = await fx.person('Lena', [OPEN]);
    const dir = fs.mkdtempSync(path.join(root, '_tmp_access_bk'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const [fresh, plain, legacy] = ['d', 'e', 'f'].map((ch) => `u${ch.repeat(16)}`);
    const bk = await openDb(path.join(dir, 'library.db'));
    await bk.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE wishlist (key TEXT PRIMARY KEY);
        CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, pass_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT '', games_limited INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE user_game_access (user_id TEXT NOT NULL, game_id TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id))`);
    await bk.run('INSERT INTO users (id, name, pass_hash, games_limited) VALUES (?, ?, ?, 0), (?, ?, ?, 1), (?, ?, ?, 0), (?, ?, ?, 0)',
        [lena.id, 'Lena', '', fresh, 'Fresh', '', plain, 'Plain', '', legacy, 'Legacy', '']);
    await bk.run('INSERT INTO user_game_access (user_id, game_id, at) VALUES (?, ?, 1), (?, ?, 1), (?, ?, 1), (?, ?, 1)', [lena.id, OPEN, lena.id, HID, fresh, HID, plain, OPEN]);
    await bk.close();
    await restoreBackup(dir, { trash, store: {}, onSave: async () => {} });
    const state = async (id) => ({ ...(await fx.db.get('SELECT games_limited AS limited FROM users WHERE id = ?', [id])), games: (await fx.db.all('SELECT game_id FROM user_game_access WHERE user_id = ? ORDER BY game_id', [id])).map((r) => r.game_id) });
    assert.deepStrictEqual(await state(lena.id), { limited: 1, games: [OPEN] }, 'копия, где Лена видела всё, её сегодняшний список не расширила');
    assert.deepStrictEqual(await state(fresh), { limited: 1, games: [HID] }, 'новый человек — флаг и строки из копии');
    assert.deepStrictEqual(await state(plain), { limited: 0, games: [OPEN] });
    // Повторное восстановление той же копии: теперь все они здесь есть — не меняется ничего
    await fx.db.run('DELETE FROM user_game_access WHERE user_id = ?', [fresh]);
    await restoreBackup(dir, { trash, store: {}, onSave: async () => {} });
    assert.deepStrictEqual((await state(fresh)).games, [], 'человек уже здесь: закрытое ему не возвращается копией');

    // Старая копия: ни столбца, ни таблицы. Человек из неё — со всеми играми, как тогда
    const old = fs.mkdtempSync(path.join(root, '_tmp_access_old'));
    t.after(() => fs.rmSync(old, { recursive: true, force: true }));
    const ob = await openDb(path.join(old, 'library.db'));
    await ob.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE wishlist (key TEXT PRIMARY KEY);
        CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, pass_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0)`);
    await ob.run('INSERT INTO users (id, name, pass_hash) VALUES (?, ?, ?)', [legacy, 'Legacy', '']);
    await ob.close();
    await restoreBackup(old, { trash, store: {}, onSave: async () => {} });
    assert.deepStrictEqual(await state(legacy), { limited: 0, games: [] });
});
test('копия и доступ к играм: круг через архив — флаг и список возвращаются, а таблица не ходит в RESTORE_TABLES', { skip: !hasSevenZip() && 'нет 7zz' }, async (t) => {
    const fx = await accessSetup(t);
    const { buildBackup, unpackBackup, restoreBackup } = require('./src/routes/backup.js');
    const { trash } = require('./src/routes/games.js');
    const lena = await fx.person('Lena', [OPEN, HID]);
    const made = fs.mkdtempSync(path.join(root, '_tmp_acc_made'));
    const opened = fs.mkdtempSync(path.join(root, '_tmp_acc_open'));
    t.after(() => { fs.rmSync(made, { recursive: true, force: true }); fs.rmSync(opened, { recursive: true, force: true }); });
    const { file } = await buildBackup(made);
    const unpacked = await unpackBackup(file, opened);
    const inside = await openDb(path.join(unpacked, 'library.db'), require('sqlite3').OPEN_READONLY);
    try {
        assert.deepStrictEqual(await inside.all('SELECT games_limited FROM users'), [{ games_limited: 1 }], 'флаг пережил VACUUM INTO');
        assert.strictEqual((await inside.get('SELECT COUNT(*) AS n FROM user_game_access')).n, 2);
    } finally { await inside.close(); }
    // Людей и доступа больше нет — как на новой установке
    await fx.db.run('DELETE FROM sessions WHERE user_id != ?', ['owner']);
    await fx.db.run('DELETE FROM users');
    await fx.db.run('DELETE FROM user_game_access');
    await restoreBackup(unpacked, { trash, store: require('./src/utils/personStores.js').owner.saves, onSave: async () => {} });
    assert.deepStrictEqual(await fx.db.all('SELECT id, games_limited FROM users'), [{ id: lena.id, games_limited: 1 }]);
    assert.deepStrictEqual((await fx.db.all('SELECT game_id FROM user_game_access WHERE user_id = ? ORDER BY game_id', [lena.id])).map((r) => r.game_id), [OPEN, HID].sort());
    // Таблицы доступа нет среди сливаемых: иначе снятый доступ вернулся бы вместе со строками копии
    assert.ok(!require('fs').readFileSync(path.join(__dirname, 'src/routes/backup.js'), 'utf8').match(/RESTORE_TABLES = \[[\s\S]*?\n\];/)[0].includes('user_game_access'));
});
// --- g2: игра остановилась или не открылась у человека ---
test('игра остановилась у человека: владельцу — тост и строка один раз, закрытая игра — 404, своя авария владельца никого не зовёт', async (t) => {
    const fx = await accessSetup(t);
    const nora = await fx.person('Nora', [OPEN]);
    const trouble = require('./src/services/gameTrouble.js');
    const toasts = [];
    const lines = [];
    const before = { toOwner: trouble.toOwner, telegram: trouble.telegram };
    trouble.toOwner = (event, data) => toasts.push([event, data]);
    trouble.telegram = { gameTrouble: async (info) => { lines.push(info); return true; } };
    trouble.seen.clear();
    trouble.sent.length = 0;
    t.after(() => { Object.assign(trouble, before); trouble.seen.clear(); trouble.sent.length = 0; });

    const body = { kind: 'crash', message: 'Cannot read properties of undefined', plugin: 'DreamX_Prefixes.js' };
    const first = await call('POST', `/api/play/${OPEN}/trouble`, { ...nora.as, json: body });
    assert.deepStrictEqual([first.status, first.data.told], [200, true]);
    assert.deepStrictEqual(toasts.map(([e, d]) => [e, d.kind, d.game, d.name]), [['game-trouble', 'crash', OPEN, 'Nora']]);
    assert.strictEqual(lines.length, 1);
    assert.strictEqual(lines[0].why, 'DreamX_Prefixes.js: Cannot read properties of undefined');
    // Тот же человек, то же устройство и игра — второй раз не зовём
    assert.strictEqual((await call('POST', `/api/play/${OPEN}/trouble`, { ...nora.as, json: body })).data.told, false);
    assert.strictEqual(toasts.length, 1);
    // Игра, которой у человека нет, отвечает как несуществующая
    assert.strictEqual((await call('POST', `/api/play/${HID}/trouble`, { ...nora.as, json: body })).status, 404);
    assert.strictEqual(toasts.length, 1);
    // Не открылся сервер игр: без игры в тексте, адрес — одним началом
    const gone = await call('POST', `/api/play/${OPEN}/trouble`, { ...nora.as, json: { kind: 'unreachable', origin: 'http://me:pw@192.168.1.5:8081/ready/key' } });
    assert.strictEqual(gone.data.told, true);
    assert.strictEqual(lines[1].origin, 'http://192.168.1.5:8081');
    assert.ok(!JSON.stringify(lines[1]).includes('pw'));
    // Владелец: свою аварию он видит сам; плохой вид — 400
    const own = await call('POST', `/api/play/${OPEN}/trouble`, { json: body });
    assert.deepStrictEqual([own.status, own.data.told], [200, false]);
    assert.strictEqual((await call('POST', `/api/play/${OPEN}/trouble`, { json: { kind: 'x' } })).status, 400);
    assert.strictEqual(toasts.length, 2);
});
// --- g2: конец ---
// --- g1: сейвы из папки игры и от прошлой копии: отвечает тот, кто отвечает, и только в свои сейвы ---
test('найденные сейвы: вопрос у каждого свой, ответ кладёт копию в сейвы ответившего; папка игры цела; чужая игра закрыта; в аудите сейвы без игры можно привязать', async (t) => {
    const fx = await accessSetup(t);
    const lena = await fx.person('Lena', [OPEN]);
    const saveDir = path.join(root, OPEN, 'www', 'save');
    fs.mkdirSync(saveDir, { recursive: true });
    fs.writeFileSync(path.join(saveDir, 'file1.rpgsave'), slotValue(1200, 5));
    const orphan = path.join(root, '_saves', 'Open_Title_v1.2');
    fs.mkdirSync(orphan, { recursive: true });
    fs.writeFileSync(path.join(orphan, 'RPG%20File1.json'), slotValue(5400, 9));
    t.after(() => {
        for (const d of [orphan, path.join(root, '_saves', OPEN), path.join(root, '_saves', '.found')]) fs.rmSync(d, { recursive: true, force: true });
    });
    const gameSide = fs.readdirSync(saveDir);

    const askFound = (who) => call('GET', `/api/saves/found/${OPEN}`, who ? who.as : {});
    assert.strictEqual((await askFound(lena)).data.folder.slots, 1);
    assert.strictEqual((await askFound()).data.folder.slots, 1, 'владельцу его вопрос');
    const took = await call('POST', `/api/saves/found/${OPEN}/take`, { ...lena.as, json: { from: 'folder' } });
    assert.deepStrictEqual([took.status, took.data.slots], [200, 1]);
    assert.strictEqual((await askFound(lena)).data.folder, null, 'Лена ответила');
    assert.strictEqual((await askFound()).data.folder.slots, 1, 'владелец не отвечал');
    assert.ok(fs.existsSync(path.join(root, '_saves', '.people', lena.id, OPEN, 'RPG%20File1.json')), 'сейв — в хранилище Лены');
    assert.ok(!fs.existsSync(path.join(root, '_saves', OPEN)), 'в сейвы владельца ничего не легло');
    assert.deepStrictEqual(fs.readdirSync(saveDir), gameSide, 'папка игры не тронута');
    // Закрытая и несуществующая игра
    assert.strictEqual((await call('POST', `/api/saves/found/${HID}/take`, { ...lena.as, json: { from: 'folder' } })).status, 404);
    // «Не нужно» — и вопрос уходит
    assert.strictEqual((await call('POST', `/api/saves/found/${OPEN}/skip`, { json: { from: 'folder' } })).status, 200);
    assert.strictEqual((await askFound()).data.folder, null);

    // Папка сейвов без игры: в аудите с цифрами и подсказкой, берётся только папка без игры
    const audit = (await call('GET', '/api/games/audit')).data.orphans.find((o) => o.id === 'Open_Title_v1.2');
    assert.deepStrictEqual([audit.kind, audit.slots, audit.minutes, audit.suggest], ['saves', 1, 90, [OPEN]]);
    assert.deepStrictEqual((await askFound()).data.previous.map((p) => p.dir), ['Open_Title_v1.2']);
    for (const dir of [OPEN, '..', '.found', 'No_Such_Dir']) {
        assert.strictEqual((await call('POST', `/api/saves/found/${OPEN}/take`, { json: { from: 'previous', dir } })).status, 400, dir);
    }
    const attach = await call('POST', `/api/saves/found/${OPEN}/take`, { json: { from: 'previous', dir: 'Open_Title_v1.2' } });
    assert.deepStrictEqual([attach.status, attach.data.slots], [200, 1]);
    assert.ok(fs.existsSync(path.join(root, '_saves', OPEN, 'RPG%20File1.json')));
    assert.ok(fs.existsSync(path.join(orphan, 'RPG%20File1.json')), 'папка-источник осталась');
});
// --- g1: конец ---
// --- g3: подсказки в игре ---
test('подсказки в игре: памятки автора из папки (Shift_JIS, UTF-8), шум и большие файлы отсеяны, заметка у каждого своя', async (t) => {
    const { db, veraId, borisId, send, keys } = await savesSetup(t);
    const folder = path.join(root, SAVE_GAME);
    const before = () => fs.readdirSync(folder, { recursive: true }).sort().join('|');
    fs.writeFileSync(path.join(folder, 'readme.txt'), 'Controls: Z to talk\r\nSecond line');
    // «あいう» в Shift_JIS: в UTF-8 такие байты не читаются
    fs.writeFileSync(path.join(folder, '操作方法.txt'), Buffer.from([0x82, 0xa0, 0x82, 0xa2, 0x82, 0xa4]));
    fs.writeFileSync(path.join(folder, 'credits.txt'), 'thanks');
    fs.writeFileSync(path.join(folder, 'README.md'), '# Apply Patch\n1. Download ZIP');
    fs.writeFileSync(path.join(folder, 'patch-config.txt'), 'x');
    fs.writeFileSync(path.join(folder, 'big.txt'), 'a'.repeat(200 * 1024 + 1));
    fs.writeFileSync(path.join(folder, 'empty.txt'), '');
    fs.mkdirSync(path.join(folder, 'hints'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'hints', 'ヒント.md'), '﻿# Hint');
    fs.mkdirSync(path.join(folder, 'www', 'js'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'www', 'js', 'plugin-notes.txt'), 'plugin');
    fs.mkdirSync(path.join(folder, 'a', 'b'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'a', 'b', 'deep.txt'), 'deep');
    const snapshot = before();
    t.after(() => db.run('DELETE FROM user_games WHERE game_id = ?', [SAVE_GAME]));

    const ask = (who, rest = '') => send('GET', `/hints/${keys[who]}/${SAVE_GAME}${rest}`);
    const info = JSON.parse((await ask('owner')).body);
    assert.deepStrictEqual(info.docs.map((d) => d.rel).sort(), ['README.md', 'hints/ヒント.md', 'readme.txt', '操作方法.txt']);
    // README заплатки перевода — не слово автора: в конец списка и с пометкой
    assert.strictEqual(info.docs[info.docs.length - 1].rel, 'README.md');
    assert.deepStrictEqual(info.docs.filter((d) => d.other).map((d) => d.rel), ['README.md']);
    assert.deepStrictEqual(info.guides, []);
    assert.strictEqual(info.note, '');

    const read = async (who, rel) => send('GET', `/hints/${keys[who]}/${SAVE_GAME}/doc?f=${encodeURIComponent(rel)}`);
    assert.strictEqual(JSON.parse((await read('owner', 'readme.txt')).body).text, 'Controls: Z to talk\nSecond line', 'переводы строк приведены к \\n');
    assert.strictEqual(JSON.parse((await read('vera', '操作方法.txt')).body).text, 'あいう', 'Shift_JIS');
    assert.strictEqual(JSON.parse((await read('owner', 'hints/ヒント.md')).body).text, '# Hint', 'метка UTF-8 снята');
    for (const rel of ['big.txt', 'credits.txt', '../../etc/passwd', '../readme.txt', 'www/js/plugin-notes.txt', 'a/b/deep.txt', '']) {
        assert.strictEqual((await read('owner', rel)).status, 404, rel);
    }
    assert.strictEqual((await send('GET', `/hints/${'0'.repeat(48)}/${SAVE_GAME}`)).status, 403, 'чужой ключ');
    // Перевод памяток: в /doc поле tl (перевода нет — null), состояние видят все, цена и «Перевести» — владельцу; без ключа нейросети — 409
    assert.strictEqual(JSON.parse((await send('GET', `/hints/${keys.vera}/${SAVE_GAME}/doc?f=readme.txt&lang=ru`)).body).tl, null);
    const tlGet = (who, key = keys[who]) => send('GET', `/hints/${key}/${SAVE_GAME}/doc-tl?lang=en`);
    const tlOwner = JSON.parse((await tlGet('owner')).body);
    assert.deepStrictEqual([tlOwner.state, tlOwner.docs['操作方法.txt'], tlOwner.reason], ['idle', { need: true, done: false }, 'no-engine']);
    const tlVera = JSON.parse((await tlGet('vera')).body);
    assert.deepStrictEqual([tlVera.reason, tlVera.price, 'README.md' in tlVera.docs], [undefined, undefined, false], 'людям цены нет, README заплатки не переводится');
    assert.strictEqual((await tlGet('vera', '0'.repeat(48))).status, 403, 'чужой ключ');
    assert.strictEqual((await send('POST', `/hints/${keys.vera}/${SAVE_GAME}/doc-tl`, { lang: 'en' })).status, 403, 'человеку нельзя');
    const tlPost = await send('POST', `/hints/${keys.owner}/${SAVE_GAME}/doc-tl`, { lang: 'en' });
    assert.deepStrictEqual([tlPost.status, JSON.parse(tlPost.body).reason], [409, 'no-engine']);
    // {search: true} лимит не обходит: пятый запрос часа уже был (409), шестой — 429, хоть с этим полем
    for (let i = 0; i < 3; i++) await send('POST', `/hints/${keys.owner}/${SAVE_GAME}/doc-tl`, { lang: 'en', search: true });
    assert.strictEqual((await send('POST', `/hints/${keys.owner}/${SAVE_GAME}/doc-tl`, { lang: 'en', search: true })).status, 409);
    assert.strictEqual((await send('POST', `/hints/${keys.owner}/${SAVE_GAME}/doc-tl`, { lang: 'en', search: true })).status, 429, 'шестой за час');
    assert.strictEqual(before(), snapshot, 'в папку игры ничего не записано');

    // Заметка личная: у владельца — games.notes, у человека — его строка user_games
    const put = (who, note) => send('POST', `/hints/${keys[who]}/${SAVE_GAME}/note`, { note });
    assert.strictEqual((await put('vera', 'Vera: key under the bridge')).status, 200);
    assert.strictEqual((await put('owner', 'Owner note')).status, 200);
    assert.strictEqual((await put('boris', 'x'.repeat(5001))).status, 400, 'длиннее предела заметки');
    assert.strictEqual(JSON.parse((await ask('vera')).body).note, 'Vera: key under the bridge');
    assert.strictEqual(JSON.parse((await ask('owner')).body).note, 'Owner note');
    assert.strictEqual(JSON.parse((await ask('boris')).body).note, '', 'у Бориса своей заметки нет, чужие не видны');
    assert.strictEqual((await db.get('SELECT notes FROM games WHERE id = ?', [SAVE_GAME])).notes, 'Owner note');
    assert.strictEqual((await db.get('SELECT notes FROM user_games WHERE user_id = ? AND game_id = ?', [veraId, SAVE_GAME])).notes, 'Vera: key under the bridge');
    assert.strictEqual(await db.get('SELECT 1 AS x FROM user_games WHERE user_id = ? AND game_id = ?', [borisId, SAVE_GAME]), undefined);
    // guides: поле есть и пустое у всех
    assert.deepStrictEqual(JSON.parse((await ask('boris')).body).guides, []);
    await db.run("UPDATE games SET notes = '' WHERE id = ?", [SAVE_GAME]);
});
test('подсказки в игре: кодировки памяток и страница получает адрес только вместе с сервером подсказок', async () => {
    const { decode } = require('./src/utils/gameDocs.js');
    assert.strictEqual(decode(Buffer.from([0xff, 0xfe, 0x42, 0x30])), 'あ', 'UTF-16 с меткой');
    assert.strictEqual(decode(Buffer.from('Привет', 'utf8')), 'Привет');
    assert.strictEqual(decode(Buffer.from([0x82, 0xa0])), 'あ', 'Shift_JIS');
    const { createGameApp } = require('./src/routes/play.js');
    const gameApp = (hints) => createGameApp({ secret: () => dbService.getSessionToken(), store: { list: async () => [] }, hints, publicDir: path.join(__dirname, 'public') });
    const srv = gameApp(null).listen(0, '127.0.0.1');
    await new Promise((r) => srv.once('listening', r));
    const status = await new Promise((resolve) => http.get({ host: '127.0.0.1', port: srv.address().port, path: `/hints/${'0'.repeat(32)}/${GAME}` }, (res) => { res.resume(); resolve(res.statusCode); }));
    srv.close();
    assert.notStrictEqual(status, 200, 'без hints адрес не отвечает');
});
// --- g3: конец ---
// --- «Слова игры»: маршруты ---
test('маршруты слов игры: words, style, line (коды не совпали — 400), /translation/terms; нет игры — 404, перевод выключен — 409', async (t) => {
    const ID = 'Words_Game';
    const translateService = require('./src/services/translate.js');
    const data = path.join(root, ID, 'www', 'data');
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(path.join(root, ID, 'www', 'index.html'), '<html><body></body></html>');
    fs.writeFileSync(path.join(data, 'System.json'), JSON.stringify({ terms: { commands: ['戦う'] } }));
    const say = (s) => ({ code: 401, indent: 0, parameters: [s] });
    fs.writeFileSync(path.join(data, 'Map001.json'), JSON.stringify({ displayName: '', events: [null, { pages: [{ list: [
        say('アリスは笑った。'), say('アリスに会った。'), say('\\C[3]ボブ\\C[0]です'), { code: 0, parameters: [] }] }] }] }));
    // Размер задан сразу — см. тест «перевод игры: включили…»
    t.after(async () => {
        const db = dbService.get();
        await db.run('DELETE FROM games WHERE id = ?', [ID]);
        await db.run('DELETE FROM game_translation WHERE id = ?', [ID]);
        await db.run("DELETE FROM terms WHERE game IN (?, '') AND src IN ('アリス', '戦う')", [ID]);
        await db.run("DELETE FROM translations WHERE src IN ('アリス', 'アリスは笑った。', 'アリスに会った。', '\\C[3]ボブ\\C[0]です')");
        fs.rmSync(path.join(root, ID), { recursive: true, force: true });
        translateService.cache.delete(ID);
        translateService.version++;
    });
    const db = dbService.get();
    await db.run("INSERT INTO games (id, title, ready, size) VALUES (?, 'Words', 1, 1024)", [ID]);
    const url = (tail) => `/api/games/${ID}/translation/${tail}`;

    assert.strictEqual((await call('GET', '/api/games/No_Such_Game/translation/words')).status, 404);
    assert.strictEqual((await call('PUT', '/api/games/No_Such_Game/translation/words', { json: { src: 'x', text: 'y' } })).status, 404);
    assert.strictEqual((await call('PUT', '/api/games/No_Such_Game/translation/style', { json: { honorifics: 'keep' } })).status, 404);
    assert.strictEqual((await call('POST', '/api/games/No_Such_Game/translation/line', { json: { src: 'x', text: 'y' } })).status, 404);
    const off = await call('GET', url('words'));
    assert.deepStrictEqual([off.status, off.data.reason], [409, 'tl-off']);

    assert.strictEqual((await call('POST', `/api/games/${ID}/translation`, { json: { lang: 'en' } })).status, 200);
    let st = '';
    for (let i = 0; i < 40 && st !== 'error'; i++) {
        await new Promise((r) => setTimeout(r, 50));
        st = (await call('GET', `/api/games/${ID}/translation`)).data.state;
    }
    const put = (src, text, lang = 'en', origin = 'machine') => db.run('INSERT OR REPLACE INTO translations (src, lang, text, engine, origin, at) VALUES (?, ?, ?, ?, ?, 1)', [src, lang, text, 'test', origin]);
    await put('アリス', 'Adina');
    await put('アリスは笑った。', 'Adina laughed.');
    await put('アリスに会った。', 'I met Adina.');
    await put('\\C[3]ボブ\\C[0]です', '\\C[3]Bob\\C[0] here');
    translateService.version++;
    (await translateService.gameText(ID)).terms = [{ src: 'アリス', kind: 'name' }];

    const list = await call('GET', url('words'));
    assert.strictEqual(list.status, 200, JSON.stringify(list.data));
    const word = list.data.items.find((x) => x.src === 'アリス');
    assert.deepStrictEqual([word.text, word.kind, word.lines, list.data.style.honorifics], ['Adina', 'name', 2, 'keep'], JSON.stringify(list.data));
    assert.strictEqual((await call('GET', url('words?q=nothing'))).data.items.length, 0);

    const saved = await call('PUT', url('words'), { json: { src: 'アリス', text: 'Amina', scope: 'game' } });
    assert.deepStrictEqual([saved.status, saved.data.swapped, saved.data.rest], [200, 2, 0], JSON.stringify(saved.data));
    assert.strictEqual((await db.get("SELECT text FROM translations WHERE src = 'アリスに会った。' AND lang = 'en'")).text, 'I met Amina.');
    assert.deepStrictEqual((await call('GET', url('words'))).data.items.find((x) => x.src === 'アリス').from, 'game');
    assert.strictEqual((await call('PUT', url('words'), { json: { text: 'x' } })).status, 400, 'без слова');
    assert.strictEqual((await call('PUT', url('words'), { json: { src: 'アリス', text: 'a\nb' } })).status, 400, 'перевод слова — одна строка');
    assert.strictEqual((await call('PUT', url('words'), { json: { src: 'アリス', gender: 'x' } })).status, 400);
    const back = await call('PUT', url('words'), { json: { src: 'アリス', revert: true } });
    assert.strictEqual(back.status, 200);
    assert.strictEqual((await call('GET', url('words'))).data.items.find((x) => x.src === 'アリス').from, 'auto', 'правка снята — закреплённое вернулось');

    const style = await call('PUT', url('style'), { json: { honorifics: 'drop' } });
    assert.deepStrictEqual([style.status, style.data], [200, { honorifics: 'drop', custom: true }]);
    assert.strictEqual((await call('PUT', url('style'), { json: { honorifics: 'x' } })).status, 400);
    assert.strictEqual((await call('GET', url('words'))).data.style.honorifics, 'drop');

    const bad = await call('POST', url('line'), { json: { src: '\\C[3]ボブ\\C[0]です', text: 'Bob here' } });
    assert.deepStrictEqual([bad.status, bad.data.reason], [400, 'tl-codes'], 'коды не совпали');
    assert.strictEqual((await call('POST', url('line'), { json: { src: 'нет такой', text: 'x' } })).status, 400);
    const good = await call('POST', url('line'), { json: { src: '\\C[3]ボブ\\C[0]です', text: '\\C[3]Bob\\C[0] speaking' } });
    assert.deepStrictEqual([good.status, good.data.text], [200, '\\C[3]Bob\\C[0] speaking']);
    assert.strictEqual((await db.get("SELECT origin FROM translations WHERE src = '\\C[3]ボブ\\C[0]です' AND lang = 'en'")).origin, 'import');

    // Правка стандартного слова для всех игр
    const all = await call('PUT', '/api/games/translation/terms', { json: { lang: 'en', src: '戦う', text: 'Combat' } });
    assert.strictEqual(all.status, 200);
    const cell = (await call('GET', '/api/games/translation/terms')).data.terms.find((x) => x.ja === '戦う').en;
    assert.deepStrictEqual([cell.text, cell.own], ['Combat', true]);
    assert.strictEqual((await call('PUT', '/api/games/translation/terms', { json: { lang: 'xx', src: '戦う', text: 'x' } })).status, 400);
    await call('PUT', '/api/games/translation/terms', { json: { lang: 'en', src: '戦う', text: '' } });
    assert.strictEqual((await call('GET', '/api/games/translation/terms')).data.terms.find((x) => x.ja === '戦う').en.own, undefined, 'пустой перевод — правка снята');
});
// --- конец ---
// --- журнал сервера не идёт в копию, снятая правка слова переживает восстановление ---
test('копия: журнал сервера лежит в папке игр, но в архив не попадает; снятая правка слова не возвращается из старой копии', { skip: !hasSevenZip() && 'нет 7zz' }, async (t) => {
    const fx = await accessSetup(t);
    const { buildBackup, unpackBackup, restoreBackup } = require('./src/routes/backup.js');
    const { trash } = require('./src/routes/games.js');
    const { WordStore } = require('./src/services/termstore.js');
    const made = fs.mkdtempSync(path.join(root, '_tmp_jr_made'));
    const opened = fs.mkdtempSync(path.join(root, '_tmp_jr_open'));
    const journal = ['server-journal.log', 'server-journal.log.1'].map((f) => path.join(root, f));
    t.after(async () => {
        fs.rmSync(made, { recursive: true, force: true });
        fs.rmSync(opened, { recursive: true, force: true });
        for (const f of journal) fs.rmSync(f, { force: true });
        await fx.db.run("DELETE FROM terms WHERE src LIKE 'jr %'");
    });
    for (const f of journal) fs.writeFileSync(f, '{"at":1,"level":"error","text":"journal-marker"}\n');
    await fx.db.run("INSERT OR REPLACE INTO terms (game, lang, src, text, kind, origin, prev, at) VALUES (?, 'en', 'jr word', 'Amina', 'name', 'user', 'Adina', 100)", [OPEN]);
    const { file } = await buildBackup(made);
    const unpacked = await unpackBackup(file, opened);
    const names = [];
    const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { names.push(e.name); if (e.isDirectory()) walk(path.join(dir, e.name)); } };
    walk(unpacked);
    assert.ok(names.includes('library.db') && names.includes('games.txt'), 'в архиве база и опись');
    assert.ok(!names.some((n) => n.startsWith('server-journal')), 'журнала в архиве нет');
    assert.ok(!fs.readFileSync(path.join(unpacked, 'games.txt'), 'utf8').includes('server-journal'), 'и в описи игр его нет');

    // Правку снимают после копии; копия со старой правкой не возвращает её
    const words = new WordStore({ version: 0, db: () => fx.db });
    await words.set(OPEN, 'en', { src: 'jr word', revert: true });
    await restoreBackup(unpacked, { trash, store: require('./src/utils/personStores.js').owner.saves, onSave: async () => {} });
    assert.deepStrictEqual({ ...await fx.db.get("SELECT text, origin FROM terms WHERE game = ? AND src = 'jr word'", [OPEN]) }, { text: 'Adina', origin: 'gone' });
    // Правка, сделанная позже снятия, главнее следа
    await words.set(OPEN, 'en', { src: 'jr word', text: 'Irina' });
    await restoreBackup(unpacked, { trash, store: require('./src/utils/personStores.js').owner.saves, onSave: async () => {} });
    assert.strictEqual((await fx.db.get("SELECT text FROM terms WHERE game = ? AND src = 'jr word'", [OPEN])).text, 'Irina');
});
// --- b2: названия сцен, «О чём игра», «Ранее в игре», «Как открыть сцену» — маршруты ---
test('названия сцен и «О чём игра» делает только владелец; «Ранее в игре», «Как открыть» и названия — человеку только у открытых игр, цена названий — только владельцу', async (t) => {
    const fx = await accessSetup(t);
    const nora = await fx.person('Nora', [OPEN]);
    const as = (method, p, opts = {}) => call(method, p, { ...opts, ...nora.as });
    // Кнопки с ценой — владельцу; у человека их нет ни для какой игры
    for (const id of [OPEN, HID]) {
        assert.strictEqual((await as('POST', `/api/gallery/${id}/titles`, { json: { lang: 'ru' } })).status, 403, id);
        assert.strictEqual((await as('POST', `/api/games/${id}/about`, { json: { lang: 'ru' } })).status, 403, id);
    }
    // Владелец без ключа нейросети и без описания: делать нечем — 409, а не трата
    for (const p of [`/api/gallery/${OPEN}/titles`, `/api/games/${OPEN}/about`]) {
        const res = await call('POST', p, { json: { lang: 'ru' } });
        assert.deepStrictEqual([res.status, res.data?.reason], [409, 'no-engine'], p);
    }
    const reads = (id) => [`/api/gallery/${id}/titles?lang=ru`, `/api/gallery/${id}/unlock?ev=m1e1p0`, `/api/recap/${id}?lang=ru&make=1`, `/api/games/${id}/about?lang=ru`];
    for (const p of reads(OPEN)) assert.strictEqual((await as('GET', p)).status, 200, p);
    for (const p of reads(HID)) {
        const res = await as('GET', p);
        assert.deepStrictEqual([res.status, needlesIn(res, p)], [404, []], p);
    }
    assert.deepStrictEqual((await as('GET', `/api/games/${OPEN}/about?lang=ru`)).data, { about: null, desc: null, engine: null, stale: false }, 'человеку — без кнопок и цены');
    assert.deepStrictEqual((await call('GET', `/api/games/${OPEN}/about?lang=ru`)).data.can, { llm: false, deepl: false });
    // Цена «Назвать сцены» — владельцу: человеку чужие траты не показываем, а у владельца ответ прежний
    for (const id of [OPEN, HID]) {
        for (const p of [`/api/gallery/${id}/titles/estimate?lang=ru`, `/api/gallery/${id}/titles/estimate/?lang=ru`, `/api/GALLERY/${id}/TITLES/Estimate?lang=ru`]) {
            const res = await as('GET', p);
            assert.deepStrictEqual([res.status, res.data?.reason, needlesIn(res, p)], [403, 'owner-only', []], p);
        }
    }
    assert.deepStrictEqual((await call('GET', `/api/gallery/${OPEN}/titles/estimate?lang=ru`)).data, { todo: 0, usd: null, sec: 0, engine: null });
    assert.deepStrictEqual((await as('GET', `/api/recap/${OPEN}?lang=de`)).data, { away: 0, text: null, engine: null, note: '' });
    // Заметка в ответе — своя (её показывает плашка и правит «Заметка на следующий раз»), заметки владельца человек не видит
    assert.strictEqual((await call('POST', `/api/games/${OPEN}/meta`, { json: { notes: 'ZQX OWNER NOTE' } })).status, 200);
    assert.strictEqual((await as('POST', `/api/games/${OPEN}/meta`, { json: { notes: 'Ключ у кузнеца' } })).status, 200);
    assert.strictEqual((await as('GET', `/api/recap/${OPEN}?lang=ru`)).data.note, 'Ключ у кузнеца');
    assert.strictEqual((await call('GET', `/api/recap/${OPEN}?lang=ru`)).data.note, 'ZQX OWNER NOTE');
    assert.deepStrictEqual((await as('GET', `/api/gallery/${OPEN}/unlock?ev=ce3`)).data, { sure: false });
    for (const ev of ['', 'm1', 'x1', 'm1e1p1x', '../m1e1']) assert.strictEqual((await call('GET', `/api/gallery/${OPEN}/unlock?ev=${encodeURIComponent(ev)}`)).status, 400, ev);
});
test('«Как открыть сцену»: seen у места сцены и мест условий — по «Пути» того, кто спрашивает; lang — места словами «Кто есть кто», служебная карта не называется', async (t) => {
    const fx = await accessSetup(t);
    const nora = await fx.person('Nora', [OPEN]);
    const personStores = require('./src/utils/personStores.js');
    const sceneUnlock = require('./src/services/sceneUnlock.js');
    const people = require('./src/services/people.js');
    t.after(() => { sceneUnlock.forget(OPEN); people.forget(OPEN); });
    const data = path.join(fx.dirs(OPEN).www, 'data');
    const put = (name, v) => fs.writeFileSync(path.join(data, name), JSON.stringify(v));
    const say = (who, text) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2, who] }, { code: 401, indent: 0, parameters: [text] }];
    const end = { code: 0, indent: 0, parameters: [] };
    // Баня в пещере ждёт переключатель 1: включают его Старик в городе и записка на служебной карте «Debug»
    put('System.json', { switches: ['', 'Bath open'], startMapId: 1, partyMembers: [] });
    put('MapInfos.json', [null, { id: 1, name: 'Town', order: 1 }, { id: 2, name: 'Cave', order: 2 }, { id: 3, name: 'Debug', order: 3 }]);
    put('Map001.json', { displayName: '', events: [null, { id: 1, name: 'Old Man', pages: [{ list: [...say('Old Man', 'Hello'), { code: 121, indent: 0, parameters: [1, 1, 0] }, end] }] }] });
    put('Map002.json', { displayName: '', events: [null, { id: 1, name: 'Bath', pages: [{ conditions: { switch1Valid: true, switch1Id: 1 }, trigger: 0, list: [...say('Lira', 'Warm'), end] }] }] });
    put('Map003.json', { displayName: '', events: [null, { id: 1, name: 'Note', pages: [{ list: [...say('Dev', 'test'), { code: 121, indent: 0, parameters: [1, 1, 0] }, end] }] }] });
    sceneUnlock.forget(OPEN);
    people.forget(OPEN);
    // Нора была в пещере, в городе — нет; у владельца «Путь» пуст
    await personStores.storesFor({ id: nora.id, isOwner: false }).journal.add(OPEN, { kind: 'map', label: 'Cave', mapId: 2 });
    const ask = async (q, as = {}) => (await call('GET', `/api/gallery/${OPEN}/unlock?ev=m2e1p0${q}`, as)).data;
    const mine = await ask('', nora.as);
    assert.deepStrictEqual([mine.sure, mine.at, mine.need[0].id, mine.need[0].where], [true, { map: 'Cave', id: 2, event: 'Bath', how: 'talk', seen: true }, 1,
        [{ map: 'Town', id: 1, event: 'Old Man', seen: false }]], 'записка на служебной карте «Debug» — не путь (SERVICE_MAP)');
    const own = await ask('');
    assert.deepStrictEqual([own.at.seen, own.need[0].where.map((x) => x.seen)], [false, [false]], 'у владельца свой «Путь»');
    // Со словами «Кто есть кто»: служебная карта — не место для человека, остальное — как в «Где её встретить»
    const shown = await ask('&lang=ru', nora.as);
    assert.deepStrictEqual([shown.at.map, shown.at.seen, shown.need[0].where.map((x) => [x.map, x.event, x.seen])], ['Cave', true, [['Town', 'Old Man', false]]], 'отладочная карта — не путь игрока');
});
test('подсказки в игре: /state — выборы из своего «Пути»; без галереи — без сцен; чужой ключ — 403', async (t) => {
    const { send, keys } = await savesSetup(t);
    const choice = (who, label, extra) => send('POST', `/journal/${keys[who]}/${SAVE_GAME}`, { kind: 'choice', label, ...extra });
    assert.strictEqual((await choice('vera', 'Пойдём?', { answer: 'Да' })).status, 200);
    assert.strictEqual((await choice('vera', 'Ещё?', { cancel: true })).status, 200);
    assert.strictEqual((await choice('owner', 'Owner?', { answer: 'No' })).status, 200);
    const state = async (who) => { const r = await send('GET', `/hints/${keys[who]}/${SAVE_GAME}/state`); return [r.status, JSON.parse(r.body)]; };
    assert.deepStrictEqual(await state('vera'), [200, { chosen: [['Пойдём?', 'Да'], ['Ещё?', null]], sceneCes: [], unseenMaps: [] }]);
    assert.deepStrictEqual(await state('owner'), [200, { chosen: [['Owner?', 'No']], sceneCes: [], unseenMaps: [] }]);
    assert.deepStrictEqual(await state('boris'), [200, { chosen: [], sceneCes: [], unseenMaps: [] }]);
    assert.strictEqual((await send('GET', `/hints/${'0'.repeat(48)}/${SAVE_GAME}/state`)).status, 403);
});
test('кто есть кто и кодовые замки в игре: /people — по своему «Пути», без описаний «потом»; лица — только людей игры; /code — цифры только из своих увиденных сцен; чужой ключ — 403', async (t) => {
    const { send, keys } = await savesSetup(t);
    const people = require('./src/services/people.js');
    t.after(() => people.forget(SAVE_GAME));
    const www = path.join(root, SAVE_GAME, 'www');
    fs.mkdirSync(path.join(www, 'img', 'faces'), { recursive: true });
    fs.writeFileSync(path.join(www, 'img', 'faces', 'Hero.png'), PNG);
    fs.writeFileSync(path.join(www, 'img', 'faces', 'Other.png'), PNG);
    fs.writeFileSync(path.join(www, 'data', 'Actors.json'), JSON.stringify([null, { id: 1, name: 'Ayla', faceName: 'Hero', faceIndex: 0, profile: 'Из деревни' }]));
    fs.writeFileSync(path.join(www, 'data', 'System.json'), JSON.stringify({ partyMembers: [1] }));
    const say = (text) => [{ code: 101, indent: 0, parameters: ['', 0, 0, 2] }, { code: 401, indent: 0, parameters: [text] }];
    fs.writeFileSync(path.join(www, 'data', 'Map001.json'), JSON.stringify({ events: [null,
        { id: 1, pages: [{ list: [...say('Записка: код от сейфа — 4821.'), { code: 0, indent: 0, parameters: [] }] }] },
        { id: 2, pages: [{ list: [...say('Номер дома 14821, не код.'), { code: 0, indent: 0, parameters: [] }] }] }] }));
    const got = async (who, p) => { const r = await send('GET', `/hints/${keys[who]}/${SAVE_GAME}${p}`); return [r.status, r.status === 200 ? JSON.parse(r.body) : r.body]; };
    const [st, d] = await got('vera', '/people?lang=ru');
    assert.deepStrictEqual([st, d.people.map((p) => [p.id, p.name, p.met, p.face, p.profile, p.start])], [200, [['a1', 'Ayla', true, { f: 'Hero', i: 0, c: 1, r: 1 }, 'Из деревни', []]]]);
    assert.ok(!('full' in d.people[0]) && !('strip' in d.people[0]) && !('places' in d), 'в игре — без «потом», лент и мест');
    // Для окна имени и карточки: написания, события на картах, группа; «Дальше с ней» — у кого нет сцен, ответ «нечего»
    assert.deepStrictEqual([d.people[0].spell, d.people[0].at, d.people[0].group], [['Ayla'], [], 'main']);
    assert.deepStrictEqual(await got('vera', '/people/a1/next'), [200, { none: true }]);
    assert.deepStrictEqual([(await got('vera', '/people/a9/next'))[0], (await got('vera', '/people/zz/next'))[0]], [404, 400]);
    const face = await send('GET', `/hints/${keys.vera}/${SAVE_GAME}/people/face?f=Hero`);
    assert.strictEqual(face.status, 200);
    for (const f of ['Other', '../img/faces/Hero']) assert.strictEqual((await send('GET', `/hints/${keys.vera}/${SAVE_GAME}/people/face?f=${encodeURIComponent(f)}`)).status, 404, f);
    assert.strictEqual((await send('GET', `/hints/${keys.vera}/${SAVE_GAME}/people/pic/zz`)).status, 404);
    // Цифры — из увиденных сцен своего «Пути»: у Веры сцена с запиской есть, у Бориса — только после «Открыть все сцены», у владельца нет
    assert.strictEqual((await send('POST', `/journal/${keys.vera}/${SAVE_GAME}`, { kind: 'scene', label: 'Записка', key: '1:1:3', map: 'Кабинет' })).status, 200);
    assert.strictEqual((await send('POST', `/journal/${keys.vera}/${SAVE_GAME}`, { kind: 'scene', label: 'Дом', key: '1:2:3' })).status, 200);
    assert.strictEqual((await send('POST', `/journal/${keys.boris}/${SAVE_GAME}/unlocked`)).status, 200);
    assert.strictEqual((await send('POST', `/journal/${keys.boris}/${SAVE_GAME}`, { kind: 'scene', label: 'Записка', key: '1:1:3' })).status, 200);
    const [cs, code] = await got('vera', '/code?n=4821');
    assert.deepStrictEqual([cs, code.seen.map((x) => [x.label, x.map, x.line])], [200, [['Записка', 'Кабинет', 'Записка: код от сейфа — 4821.']]], '«14821» — не это число');
    assert.deepStrictEqual((await got('vera', '/code?n=482'))[1], { seen: [] });
    assert.deepStrictEqual((await got('vera', '/code?n=x,12'))[1], { seen: [] }, 'не цифры и меньше трёх — не ищем');
    assert.deepStrictEqual((await got('boris', '/code?n=4821'))[1], { seen: [] }, 'сцены «Открыть все сцены» — не увиденное');
    assert.deepStrictEqual((await got('owner', '/code?n=4821'))[1], { seen: [] });
    for (const p of ['/people?lang=ru', '/people/face?f=Hero', '/people/a1/next', '/code?n=4821']) assert.strictEqual((await send('GET', `/hints/${'0'.repeat(48)}/${SAVE_GAME}${p}`)).status, 403, p);
});
// --- b2: конец ---
// --- «Кто есть кто» (routes/people.js): права ---
test('кто есть кто: людям — список и лица у открытых игр; описать, цена и правка — только владельцу; правку видят все', async (t) => {
    const fx = await accessSetup(t);
    const people = require('./src/services/people.js');
    t.after(async () => { people.forget(OPEN); await fx.db.run('DELETE FROM game_people WHERE game_id = ?', [OPEN]); });
    const www = fx.dirs(OPEN).www;
    fs.mkdirSync(path.join(www, 'img', 'faces'), { recursive: true });
    fs.writeFileSync(path.join(www, 'img', 'faces', 'Hero.png'), PNG);
    fs.writeFileSync(path.join(www, 'img', 'faces', 'Other.png'), PNG);
    fs.writeFileSync(path.join(www, 'data', 'Actors.json'), JSON.stringify([null, { id: 1, name: 'Ayla', faceName: 'Hero', faceIndex: 0 }]));
    fs.writeFileSync(path.join(www, 'data', 'System.json'), JSON.stringify({ partyMembers: [1] }));
    const nora = await fx.person('Nora', [OPEN]);
    const as = (method, p, opts = {}) => call(method, p, { ...opts, ...nora.as });
    const list = await as('GET', `/api/people/${OPEN}?lang=ru`);
    assert.deepStrictEqual([list.status, list.data.people.map((p) => [p.id, p.name, p.met, p.face])], [200, [['a1', 'Ayla', true, { f: 'Hero', i: 0, c: 1, r: 1 }]]]);
    assert.ok(!('estimate' in list.data), 'цены человеку нет');
    const face = await as('GET', `/api/people/${OPEN}/face?f=Hero`);
    assert.deepStrictEqual([face.status, face.headers['content-type'], face.raw.equals(PNG)], [200, 'image/png', true]);
    for (const f of ['Other', '../img/faces/Hero', '']) assert.strictEqual((await as('GET', `/api/people/${OPEN}/face?f=${encodeURIComponent(f)}`)).status, 404, `лист не из людей игры: ${f}`);
    // Золотая точка и «Ранее в игре» — людям по своему сейву и «Пути»: «Путь» пуст — никого
    const recent = await as('GET', `/api/people/${OPEN}/recent?lang=ru`);
    assert.deepStrictEqual([recent.status, recent.data], [200, { people: [] }]);
    const ready = await as('GET', `/api/people/${OPEN}/ready`);
    assert.ok(ready.status === 200 && (ready.data.pending === true || typeof ready.data.ready === 'object'), JSON.stringify(ready.data));
    for (const p of [`/api/people/${HID}?lang=ru`, `/api/people/${HID}/face?f=Hero`, `/api/people/${HID}/ready`, `/api/people/${HID}/recent?lang=ru`]) {
        const res = await as('GET', p);
        assert.deepStrictEqual([res.status, needlesIn(res, p)], [404, []], p);
    }
    for (const [m, p, json] of [['GET', `/api/people/${OPEN}/estimate?lang=ru`], ['POST', `/api/people/${OPEN}`, { lang: 'ru' }], ['PUT', `/api/people/${OPEN}/a1`, { lang: 'ru', role: 'x' }]]) {
        assert.strictEqual((await as(m, p, json ? { json } : {})).status, 403, `${m} ${p}`);
    }
    // Владелец без ключа нейросети: описать нечем — 409, а не трата; правка — и без ключа
    const made = await call('POST', `/api/people/${OPEN}`, { json: { lang: 'ru' } });
    assert.deepStrictEqual([made.status, made.data?.reason], [409, 'no-engine']);
    assert.deepStrictEqual((await call('GET', `/api/people/${OPEN}/estimate?lang=ru`)).data, { todo: 0, usd: null, sec: 0, engine: null });
    assert.strictEqual((await call('PUT', `/api/people/${OPEN}/a1`, { json: { lang: 'ru', role: 'Героиня' } })).status, 200);
    assert.deepStrictEqual((await as('GET', `/api/people/${OPEN}?lang=ru`)).data.people.map((p) => [p.role, p.edited]), [['Героиня', ['role']]]);
    assert.strictEqual((await as('GET', `/api/people/${OPEN}?lang=en`)).data.people[0].role, '', 'правка — на своём языке');
    // «Это разные люди»: ключ другого — как у людей, значение — да/нет
    for (const [p, json] of [[`/api/people/${OPEN}/a1`, { lang: 'ru', role: 5 }], [`/api/people/${OPEN}/zz`, { lang: 'ru', role: 'x' }], [`/api/people/${OPEN}/a1`, { lang: 'ru', apart: { zz: true } }],
      [`/api/people/${OPEN}/a1`, { lang: 'ru', apart: { a2: 'yes' } }], [`/api/people/${OPEN}/a1`, { lang: 'ru', apart: ['a2'] }]]) assert.strictEqual((await call('PUT', p, { json })).status, 400, `${p} ${JSON.stringify(json)}`);
    assert.strictEqual((await call('PUT', `/api/people/${OPEN}/a7`, { json: { lang: 'ru', role: 'x' } })).status, 404, 'нет такого человека');
});
test('кто есть кто: картинка человека без листа лиц (спрайт карты) — людям открытых игр, только отпечатки из решения игры', async (t) => {
    const fx = await accessSetup(t);
    const people = require('./src/services/people.js');
    people.forget(OPEN);
    t.after(() => people.dropGame(OPEN));
    const www = fx.dirs(OPEN).www;
    // Лист 12×8 клеток 48×48: у первого персонажа (клетка 48,0) — светлая фигура на прозрачном
    const zlib = require('zlib');
    const W = 576, H = 384;
    const raw = Buffer.alloc((W * 4 + 1) * H);
    for (let y = 8; y < 44; y++) for (let x = 56; x < 88; x++) Buffer.from([230, 200, 120, 255]).copy(raw, y * (W * 4 + 1) + 1 + x * 4);
    const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([len, td, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
    fs.mkdirSync(path.join(www, 'img', 'characters'), { recursive: true });
    fs.writeFileSync(path.join(www, 'img', 'characters', 'People1.png'), Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
    fs.writeFileSync(path.join(www, 'data', 'Actors.json'), JSON.stringify([null, { id: 1, name: 'Bob', characterName: 'People1', characterIndex: 0 }]));
    fs.writeFileSync(path.join(www, 'data', 'System.json'), JSON.stringify({ partyMembers: [1] }));
    const nora = await fx.person('Nora', [OPEN]);
    const as = (method, p) => call(method, p, nora.as);
    await people.portraitsOf(OPEN);
    const list = await as('GET', `/api/people/${OPEN}?lang=ru`);
    const pic = list.data.people[0]?.pic;
    assert.deepStrictEqual([list.status, list.data.people[0]?.face, pic && Object.keys(pic).sort(), pic?.px], [200, null, ['px', 'u'], 1]);
    const img = await as('GET', `/api/people/${OPEN}/pic/${pic.u}`);
    assert.deepStrictEqual([img.status, img.headers['content-type'], img.headers['cache-control'], img.raw.readUInt32BE(16), img.raw.readUInt32BE(20)], [200, 'image/png', 'private, max-age=86400', 48, 48]);
    for (const p of [`/api/people/${OPEN}/pic/${'0'.repeat(20)}`, `/api/people/${OPEN}/pic/zz`]) assert.strictEqual((await as('GET', p)).status, 404, p);
    const hidden = `/api/people/${HID}/pic/${pic.u}`;
    const hid = await as('GET', hidden);
    assert.deepStrictEqual([hid.status, needlesIn(hid, hidden)], [404, []]);
});
// --- gca: «Спросить игру» — маршруты ---
// Игра с одной картой: Старейшина знает, где ключ
function askHttpGame(www) {
    fs.mkdirSync(path.join(www, 'img'), { recursive: true });
    fs.writeFileSync(path.join(www, 'data', 'MapInfos.json'), JSON.stringify([null, { id: 1, name: 'MAP001' }, { id: 2, name: 'MAP002' }]));
    fs.writeFileSync(path.join(www, 'data', 'Map001.json'), JSON.stringify({ displayName: 'Village', events: [null,
        { id: 1, name: 'Elder', pages: [{ conditions: {}, list: [{ code: 101, parameters: ['', 0, 0, 2, 'Elder'] }, { code: 401, parameters: ['The key is in the well.'] }, { code: 0, parameters: [] }] }] },
        { id: 2, name: 'Gate', pages: [{ conditions: {}, list: [{ code: 201, parameters: [0, 2, 1, 1, 0, 0] }, { code: 0, parameters: [] }] }] }] }));
    fs.writeFileSync(path.join(www, 'data', 'Map002.json'), JSON.stringify({ displayName: 'Cave', events: [null,
        { id: 1, name: 'Witch', pages: [{ conditions: {}, list: [{ code: 101, parameters: ['', 0, 0, 2, 'Witch'] }, { code: 401, parameters: ['I keep the cellar key.'] }, { code: 0, parameters: [] }] }] }] }));
}
test('спросить игру: цена и вопрос — человеку только у открытых игр; без ключа — поиск по тому, что он видел; сколько потрачено сегодня — только владельцу', async (t) => {
    const fx = await accessSetup(t);
    const nora = await fx.person('Nora', [OPEN]);
    const as = (method, p, opts = {}) => call(method, p, { ...opts, ...nora.as });
    const personStores = require('./src/utils/personStores.js');
    t.after(() => fx.db.run('DELETE FROM ask_log'));
    askHttpGame(fx.dirs(OPEN).www);
    await personStores.storesFor({ id: nora.id }).journal.add(OPEN, { kind: 'map', label: 'Village', mapId: 1 });
    const price = await as('GET', `/api/ask/${OPEN}/price`);
    assert.deepStrictEqual([price.status, price.data], [200, { allowed: false, reason: 'no-engine', usd: null }]);
    const q = await as('POST', `/api/ask/${OPEN}`, { json: { q: 'where is the key', lang: 'en' } });
    assert.deepStrictEqual([q.status, q.data.reason, q.data.search.map((s) => [s.kind, s.place, s.event])], [200, 'no-engine', [['event', 'Village', 'Elder']]], 'без ключа — поиск, Пещеры нет');
    assert.deepStrictEqual(q.data.more, { game: 1 });
    const owner = await call('POST', `/api/ask/${OPEN}`, { json: { q: 'where is the key', lang: 'en', spoilers: true } });
    assert.deepStrictEqual(owner.data.search.map((s) => s.event).sort(), ['Elder', 'Witch'], 'со спойлерами — и то, где не был');
    for (const [m, p, json] of [['GET', `/api/ask/${HID}/price`], ['POST', `/api/ask/${HID}`, { q: 'key', lang: 'en' }]]) {
        const res = await as(m, p, json ? { json } : {});
        assert.deepStrictEqual([res.status, needlesIn(res, p)], [404, []], p);
    }
    assert.strictEqual((await as('GET', '/api/ask/today')).status, 403, 'расход — только владельцу');
    const today = await call('GET', '/api/ask/today');
    assert.deepStrictEqual([today.status, today.data.cap, today.data.on, today.data.people], [200, 20, false, { usd: 0, asked: 0 }]);
    assert.strictEqual((await as('POST', `/api/ask/${OPEN}`, { json: { lang: 'en' } })).status, 400, 'пустой вопрос');
    assert.strictEqual((await call('POST', `/api/ask/${NOPE}`, { json: { q: 'key', lang: 'en' } })).status, 404);
    assert.strictEqual((await call('POST', `/api/ask/..%2Fx`, { json: { q: 'key', lang: 'en' } })).status, 400);
});
test('спросить игру в игре: цена, вопрос и «Застрял» — за того, чьим ключом открыта игра, по его «Пути»; чужой ключ — 403', async (t) => {
    const { send, keys } = await savesSetup(t);
    askHttpGame(path.join(root, SAVE_GAME, 'www'));
    assert.strictEqual((await send('POST', `/journal/${keys.vera}/${SAVE_GAME}`, { kind: 'map', label: 'Village', mapId: 1 })).status, 200);
    const ask = async (who, body) => { const r = await send('POST', `/hints/${keys[who]}/${SAVE_GAME}/ask`, body); return [r.status, JSON.parse(r.body || '{}')]; };
    const [s1, vera] = await ask('vera', { q: 'where is the key', lang: 'en' });
    assert.deepStrictEqual([s1, vera.search.map((s) => s.event)], [200, ['Elder']]);
    const [, boris] = await ask('boris', { q: 'where is the key', lang: 'en' });
    assert.deepStrictEqual([boris.search, boris.more], [[], { game: 2 }], 'Борис нигде не был — у него своё увиденное');
    const [, stuck] = await ask('vera', { stuck: { mapId: 1, self: [] }, lang: 'en' });
    assert.deepStrictEqual(stuck.stuck, { place: 'Village', exits: [{ name: 'Cave', visited: false, ev: 2 }], todo: [], scenes: 0 });
    const price = await send('GET', `/hints/${keys.vera}/${SAVE_GAME}/ask`);
    assert.deepStrictEqual([price.status, JSON.parse(price.body)], [200, { allowed: false, reason: 'no-engine', usd: null }]);
    assert.strictEqual((await send('POST', `/hints/${'0'.repeat(48)}/${SAVE_GAME}/ask`, { q: 'key', lang: 'en' })).status, 403);
    assert.strictEqual((await send('GET', `/hints/${'0'.repeat(48)}/${SAVE_GAME}/ask`)).status, 403);
});
test('настройки: «Проверить модель» — только владельцу и фоном; итог — на адрес и модель, без ключа; другая модель — свой итог', async (t) => {
    const modelCheck = require('./src/services/modelCheck.js');
    const { secret, setSavedSecret } = require('./src/utils/secrets.js');
    const { DEEPSEEK } = require('./src/services/llm.js');
    const env = process.env.LLM_API;
    delete process.env.LLM_API;
    // Служба как у OpenAI: список моделей принимает ключ, на всё остальное модель отвечает «{}» — ответа нет ни на что. Первый
    // запрос ждёт gate: пока он не отпущен, проверка идёт. Сеть в этих тестах выключена — отвечает подмена fetch
    const base = 'http://llm.test:1234/v1';
    const models = [];
    let gate = null;
    // Цена запроса, которую служба называет сама (OpenRouter, usage.cost); null — не называет
    let cost = null;
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
        const u = String(url);
        if (u === `${base}/models`) return new Response('{"data":[]}', { status: 200 });
        if (u !== `${base}/chat/completions` && u !== `${DEEPSEEK.base}/chat/completions`) throw new Error(`сеть: ${u}`);
        models.push(JSON.parse(opts.body).model);
        if (gate) await gate;
        const usage = { prompt_tokens: 10, completion_tokens: 2, ...(cost === null ? {} : { cost }) };
        return new Response(JSON.stringify({ model: 'served-model', choices: [{ message: { content: '{}' } }], usage }), { status: 200 });
    });
    t.after(async () => {
        await modelCheck.running();
        await call('POST', '/api/settings/llm', { json: { key: '' } });
        await dbService.get().run("DELETE FROM settings WHERE key = 'llm_check'");
        if (env !== undefined) process.env.LLM_API = env;
        await dropUsers();
    });
    const state = async (q = '') => (await call('GET', `/api/settings/llm/test${q}`)).data;
    // Нейросети нет — проверять нечего
    await call('POST', '/api/settings/llm', { json: { key: '' } });
    assert.deepStrictEqual(await state(), { state: 'idle', saved: null, result: null });
    const none = await call('POST', '/api/settings/llm/test', { json: {} });
    assert.deepStrictEqual([none.status, none.data.reason], [409, 'no-engine']);

    assert.strictEqual((await call('POST', '/api/settings/llm', { json: { key: `${base} qwen3 good-key` } })).status, 200);
    assert.deepStrictEqual(await state(), { state: 'idle', saved: { model: 'qwen3', deepseek: false }, result: null });
    let release;
    gate = new Promise((r) => { release = r; });
    const started = await call('POST', '/api/settings/llm/test', { json: { lang: 'ru' } });
    assert.deepStrictEqual([started.status, started.data.state, started.data.model, started.data.total, started.data.done], [202, 'running', 'qwen3', 8, 0]);
    const again = await call('POST', '/api/settings/llm/test', { json: {} });
    assert.deepStrictEqual([again.status, again.data.reason], [409, 'running'], 'одна проверка за раз');
    assert.strictEqual((await state()).task, 'translate', 'ход виден');
    gate = null;
    release();
    await modelCheck.running();
    const done = await call('GET', '/api/settings/llm/test');
    assert.strictEqual(done.data.state, 'idle');
    const r = done.data.result;
    assert.deepStrictEqual([r.model, r.lang, r.groups.length], [{ asked: 'qwen3', reported: 'served-model' }, 'ru', 7]);
    assert.deepStrictEqual(r.groups.find((g) => g.id === 'titles'), { id: 'titles', verdict: 'bad', reasons: [{ code: 'invalid', n: 1, of: 1 }], sec: r.groups.find((g) => g.id === 'titles').sec });
    assert.ok(!done.raw.toString().includes('good-key'), 'ключа в ответе нет');
    const row = (await dbService.get().get("SELECT value FROM settings WHERE key = 'llm_check'")).value;
    assert.ok(!row.includes('good-key') && !row.includes('llm.test'), 'в базе — без ключа и адреса');
    assert.strictEqual(done.headers['cache-control'], 'no-store');

    // Другая модель той же службы: свой итог, сохранённая не меняется
    assert.strictEqual((await call('POST', '/api/settings/llm/test', { json: { model: 'vendor/other-model:free' } })).status, 202);
    await modelCheck.running();
    assert.ok(models.includes('vendor/other-model:free'));
    assert.strictEqual(secret('llm'), `${base}|qwen3|good-key`);
    assert.strictEqual((await state('?model=vendor/other-model:free')).result.model.asked, 'vendor/other-model:free');
    assert.strictEqual((await state()).result.model.asked, 'qwen3');
    const bad = await call('POST', '/api/settings/llm/test', { json: { model: 'two words' } });
    assert.deepStrictEqual([bad.status, bad.data.reason], [400, 'bad-model']);

    // Только владельцу: проверка тратит его деньги
    await addUser('Mila', 'mila-pass-1');
    const mila = cookieFrom(await loginAs('Mila', 'mila-pass-1')).value;
    for (const method of ['GET', 'POST']) {
        const res = await call(method, '/api/settings/llm/test', { ...withCookie(mila), json: method === 'POST' ? {} : undefined });
        assert.deepStrictEqual([res.status, res.data?.reason], [403, 'owner-only'], method);
    }
    // Сменили модель — итог прежней строка больше не показывает
    await call('POST', '/api/settings/llm', { json: { key: `${base} qwen3:14b good-key` } });
    assert.strictEqual((await state()).result, null);

    // «$ за месяц» строки «Нейросеть» — наша оценка по ценам DeepSeek (translate.addCost): цена, что назвала служба сама, туда не идёт
    const translate = require('./src/services/translate.js');
    const spent = async () => (await translate.costMonth('llm')) || 0;
    const before = await spent();
    cost = 0.25;
    assert.strictEqual((await call('POST', '/api/settings/llm/test', { json: {} })).status, 202);
    await modelCheck.running();
    const paid = (await state()).result.totals;
    assert.deepStrictEqual([paid.usdFrom, paid.usd, await spent()], ['service', 0.25 * paid.requests, before], 'цена службы — в итоге, но не в $ за месяц');
    // DeepSeek — по таблице цен, и в $ за месяц
    cost = null;
    setSavedSecret('llm', 'sk-0123456789abcdef0123');
    assert.strictEqual((await call('POST', '/api/settings/llm/test', { json: {} })).status, 202);
    await modelCheck.running();
    const ds = (await state()).result.totals;
    assert.ok(ds.usdFrom === 'prices' && ds.usd > 0, JSON.stringify(ds));
    assert.ok(Math.abs((await spent()) - before - ds.usd) < 1e-6, `${await spent()} − ${before} ≠ ${ds.usd}`);
});
test('«Файлы» игры: только владелец, только чтение; «..», чужая ссылка и закрытые файлы не открываются; CG карточки отвечает по игре', async (t) => {
    t.after(dropUsers);
    await addUser('Fia', 'fia-pass-1');
    const fia = withCookie(cookieFrom(await loginAs('Fia', 'fia-pass-1')).value);
    const dir = path.join(root, GAME);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'files-out-'));
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret');
    fs.symlinkSync(outside, path.join(dir, 'zz_out'));
    fs.writeFileSync(path.join(dir, '.env'), 'KEY=1');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'plain notes');
    t.after(() => { fs.rmSync(path.join(dir, 'zz_out'), { force: true }); fs.rmSync(path.join(dir, '.env'), { force: true }); fs.rmSync(path.join(dir, 'notes.txt'), { force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
    const q = (what, f) => `/api/game-files/${GAME}/${what}?f=${encodeURIComponent(f)}`;
    for (const p of [q('list', ''), q('text', 'notes.txt'), q('raw', 'notes.txt')]) {
        const res = await call('GET', p, fia);
        assert.deepStrictEqual([res.status, res.data?.reason], [403, 'owner-only'], `человеку: ${p}`);
    }
    for (const method of ['POST', 'PUT', 'DELETE']) assert.notStrictEqual((await call(method, q('list', ''), { json: {} })).status, 200, method);
    const list = await call('GET', q('list', ''));
    assert.strictEqual(list.status, 200);
    assert.ok(list.data.entries.some((e) => e.name === 'www' && e.type === 'dir'));
    assert.ok(!list.data.entries.some((e) => e.name === 'zz_out'), 'ссылка наружу не видна');
    assert.strictEqual(list.data.entries.find((e) => e.name === '.env').locked, true);
    assert.deepStrictEqual((await call('GET', q('text', 'notes.txt'))).data, { text: 'plain notes', size: 11, truncated: false, pretty: false });
    const codes = async (what, f) => (await call('GET', q(what, f))).status;
    assert.strictEqual(await codes('list', '../'), 400);
    assert.strictEqual(await codes('text', '../../etc/passwd'), 400);
    assert.strictEqual(await codes('list', 'zz_out'), 400);
    assert.strictEqual(await codes('text', 'zz_out/secret.txt'), 400);
    assert.strictEqual(await codes('raw', '.env'), 403);
    assert.strictEqual(await codes('text', 'нет.txt'), 404);
    assert.strictEqual((await call('GET', `/api/game-files/..%2F${GAME}/list`)).status, 400);
    assert.strictEqual((await call('GET', '/api/game-files/_saves/list')).status, 400, 'служебные папки — не игра');
    assert.strictEqual((await call('GET', `/api/game-files/${GAME}/list?f=a&f=b`)).status, 400, 'двойной f');
    // CG карточки: ответ есть у любой игры, галереи нет — пусто
    const picks = await call('GET', `/api/gallery/${GAME}/picks`);
    assert.deepStrictEqual([picks.status, Array.isArray(picks.data.frames), picks.data.held], [200, true, false]);
    assert.strictEqual((await call('GET', '/api/gallery/..%2Fx/picks')).status, 400);
});
test('«Журнал» и расходы нейросети: только владельцу; строки очищены от ключей, уровень и метка отбирают, расходы — итоги и страница', async (t) => {
    t.after(dropUsers);
    await addUser('Gina', 'gina-pass-1');
    const gina = cookieFrom(await loginAs('Gina', 'gina-pass-1')).value;
    for (const p of ['/api/settings/journal', '/api/settings/llm/spend']) {
        const res = await call('GET', p, withCookie(gina));
        assert.deepStrictEqual([res.status, res.data?.reason], [403, 'owner-only'], p);
    }
    const mark = `hj${Date.now()}`;
    const quiet = process.stderr.write;
    process.stderr.write = () => true;
    try {
        console.error(`[Журнал-тест] Игра: ${mark} ошибка, Authorization: Bearer abcdefghijklmnop1234567890 и api_key=sk-abcdefghijklmnopqrstuvwx`);
        console.warn(`[Журнал-тест] Игра: ${mark} предупреждение`);
        console.log(`[Журнал-тест] Игра: ${mark} обычное сообщение`);
    } finally {
        process.stderr.write = quiet;
    }
    const get = (q) => call('GET', `/api/settings/journal?${q}`);
    const all = await get(`level=all&q=${mark}`);
    assert.strictEqual(all.status, 200);
    assert.deepStrictEqual(all.data.lines.map((l) => l.level), ['info', 'warn', 'error'], 'новые сверху');
    assert.ok(all.data.tags.some((x) => x.tag === 'Журнал-тест' && x.n >= 3));
    assert.ok(!JSON.stringify(all.data).includes('abcdefghijklmnop'), 'ключи скрыты');
    assert.deepStrictEqual((await get(`level=error&q=${mark}`)).data.lines.map((l) => l.level), ['error']);
    assert.deepStrictEqual((await get(`level=warn&q=${mark}`)).data.lines.map((l) => l.level), ['warn', 'error']);
    assert.strictEqual((await get(`level=all&tag=${encodeURIComponent('Журнал-тест')}&q=${mark}`)).data.lines.length, 3);
    assert.strictEqual((await get('level=bogus&q=nothing-like-this-xyz')).data.lines.length, 0, 'неизвестный уровень — как «всё»');
    const spend = await call('GET', '/api/settings/llm/spend?kind=nope&limit=5');
    assert.strictEqual(spend.status, 200);
    assert.deepStrictEqual(Object.keys(spend.data).sort(), ['kinds', 'month', 'more', 'rows', 'today']);
});
test('«Задачи»: только владельцу; список с последним проходом и итогами, история страницами, 404 на чужое имя, кнопка без подтверждения платной не запускает', async (t) => {
    t.after(dropUsers);
    await addUser('Hana', 'hana-pass-1');
    const hana = cookieFrom(await loginAs('Hana', 'hana-pass-1')).value;
    for (const [m, p] of [['GET', '/api/settings/jobs'], ['GET', '/api/settings/jobs/lookup/history'], ['POST', '/api/settings/jobs/lookup/run']]) {
        const res = await call(m, p, { ...withCookie(hana), json: m === 'POST' ? {} : undefined });
        assert.deepStrictEqual([res.status, res.data?.reason], [403, 'owner-only'], `${m} ${p}`);
    }
    const list = await call('GET', '/api/settings/jobs');
    assert.strictEqual(list.status, 200);
    assert.deepStrictEqual(Object.keys(list.data).sort(), ['jobs', 'keepDays', 'now', 'polls', 'totals']);
    assert.deepStrictEqual(Object.keys(list.data.totals).sort(), ['error', 'running', 'runs']);
    const trash = list.data.jobs.find((j) => j.id === 'trash');
    assert.deepStrictEqual([trash.group, trash.mode], ['service', 'none']);
    assert.ok(list.data.jobs.every((j) => Array.isArray(j.strip) && 'blocked' in j && 'off' in j));
    const hist = await call('GET', '/api/settings/jobs/trash/history?before=abc&limit=5');
    assert.deepStrictEqual([hist.status, Array.isArray(hist.data.rows), typeof hist.data.more], [200, true, 'boolean']);
    assert.strictEqual((await call('GET', '/api/settings/jobs/constructor/history')).status, 404);
    assert.strictEqual((await call('POST', '/api/settings/jobs/nope/run', { json: {} })).status, 404);
    const noButton = await call('POST', '/api/settings/jobs/trash/run', { json: {} });
    assert.deepStrictEqual([noButton.status, noButton.data.reason], [409, 'no-button']);
    // Платная без confirmed не стартует ни при каком ключе: причина — нет ключа, выключено или «нужно подтверждение», но не 200
    const paid = await call('POST', '/api/settings/jobs/lookup/run', { json: {} });
    assert.strictEqual(paid.status, 409);
});
// --- Друзья в этой игре (services/friendsProgress.js, routes/journal.js) ---
test('Друзья в этой игре: взаимно, по согласию, без мест и заметок; выборы по номеру только по встреченным вопросам', async (t) => {
    const { veraId, borisId, as, send, keys, db } = await savesSetup(t);
    t.after(async () => {
        for (const table of ['person_public', 'person_hidden_games', 'person_blocks']) await db.run(`DELETE FROM ${table}`);
        await othersSvc.reload();
        othersSvc.forgetWrites();
    });
    const put = (who, json) => call('PUT', '/api/account/others', { ...as[who], json });
    const friends = async (who) => (await call('GET', `/api/journal/${SAVE_GAME}/friends`, as[who])).data;
    const picks = async (who) => (await call('GET', `/api/journal/${SAVE_GAME}/choices/friends`, as[who])).data;
    const post = (who, body) => send('POST', `/journal/${keys[who]}/${SAVE_GAME}`, body);
    const ask = (who, key, label, options) => send('POST', `/journal/${keys[who]}/${SAVE_GAME}/ask`, { key, label, options });
    const names = async (who) => (await friends(who)).friends.map((f) => f.name);
    await put('vera', { name: 'Vera' });
    await put('boris', { name: 'Boris' });
    await put('owner', { name: 'Хозяин' });

    // Никто не показывает: Вере предлагают показывать (есть кому открыть игру), друзей нет
    assert.deepStrictEqual(await friends('vera'), { me: { share: '' }, offer: true, friends: [] });
    // Борис показывает, Вера нет — Вера ничего не получает; Вера выбрала «нет» — предложения больше нет
    await put('boris', { share: true });
    assert.deepStrictEqual(await friends('vera'), { me: { share: '' }, offer: true, friends: [] });
    await put('vera', { share: false });
    assert.deepStrictEqual(await friends('vera'), { me: { share: 'off' }, offer: false, friends: [] });
    // Вера включила, Борис выключил — тоже пусто
    await put('vera', { share: true });
    await put('boris', { share: false });
    assert.deepStrictEqual((await friends('vera')).friends, []);
    await put('boris', { share: true });

    // У Бориса часы, оценка, ручной статус, заметка и списки, концовка. Заметка, списки и «играл» не уходят
    await db.run("INSERT OR REPLACE INTO user_games (user_id, game_id, playtime, lastPlayed, rating, status, notes, lists, at) VALUES (?, ?, 7260, 99, 5, 'done', 'secret', '[\"x\"]', 1)", [borisId, SAVE_GAME]);
    assert.strictEqual((await post('boris', { kind: 'start', how: 'new', label: 'Начало', mapId: 1, line: 'runbor01' })).status, 200);
    assert.strictEqual((await post('boris', { kind: 'ending', label: 'END A', key: 'text:end a', line: 'runbor01' })).status, 200);
    assert.strictEqual((await post('boris', { kind: 'map', label: 'Секретный подвал', mapId: 7, line: 'runbor01' })).status, 200);
    const seen = await friends('vera');
    assert.deepStrictEqual(seen.friends, [{ name: 'Boris', minutes: 121, endings: { found: 1 }, rating: 5, status: 'done' }]);
    assert.deepStrictEqual(Object.keys(seen), ['me', 'offer', 'friends']);
    for (const bad of ['secret', 'Секретный подвал', borisId, 'lastPlayed', 'notes', 'lists']) assert.ok(!JSON.stringify(seen).includes(bad), bad);
    // Автоматический статус (не из списка) не уходит; часы меньше минуты без оценки и статуса — строки нет
    await db.run("UPDATE user_games SET status = 'auto-played' WHERE user_id = ?", [borisId]);
    assert.strictEqual((await friends('vera')).friends[0].status, '');
    await db.run("UPDATE user_games SET status = 'done' WHERE user_id = ?", [borisId]);

    // Владелец показывает — его часы и статус из games, под его именем для других; строки по часам
    await db.run("UPDATE games SET playtime = 600, rating = 3, status = 'playing' WHERE id = ?", [SAVE_GAME]);
    await put('owner', { share: true });
    assert.deepStrictEqual((await friends('vera')).friends.map((f) => [f.name, f.minutes, f.rating, f.status]), [['Boris', 121, 5, 'done'], ['Хозяин', 10, 3, 'playing']]);
    assert.deepStrictEqual(await names('boris'), ['Хозяин'], 'у Веры нет ни часов, ни оценки — строки нет');
    await db.run("UPDATE games SET playtime = 0, rating = 0, status = '' WHERE id = ?", [SAVE_GAME]);
    assert.deepStrictEqual(await names('vera'), ['Boris'], 'владелец без чего показать — без строки');

    // Борис скрыл эту игру — Вера его не видит, и сам Борис чужих тут не видит
    assert.strictEqual((await call('PUT', `/api/account/others/games/${SAVE_GAME}`, { ...as.boris, json: { hidden: true } })).status, 200);
    assert.deepStrictEqual(await names('vera'), []);
    assert.deepStrictEqual((await friends('boris')).friends, []);
    await call('PUT', `/api/account/others/games/${SAVE_GAME}`, { ...as.boris, json: { hidden: false } });
    assert.deepStrictEqual(await names('vera'), ['Boris']);
    // Вера скрыла игру сама — тоже ничего чужого
    await call('PUT', `/api/account/others/games/${SAVE_GAME}`, { ...as.vera, json: { hidden: true } });
    assert.deepStrictEqual((await friends('vera')).friends, []);
    await call('PUT', `/api/account/others/games/${SAVE_GAME}`, { ...as.vera, json: { hidden: false } });
    // Блокировка в любую сторону — друг пропал у обоих, без вести второму
    assert.strictEqual((await call('PUT', `/api/account/blocks/${borisId}`, as.vera)).status, 200);
    assert.deepStrictEqual(await names('vera'), []);
    assert.ok(!(await names('boris')).includes('Vera'));
    await call('DELETE', `/api/account/blocks/${borisId}`, as.vera);
    await call('PUT', `/api/account/blocks/${veraId}`, as.boris);
    assert.deepStrictEqual(await names('vera'), []);
    await call('DELETE', `/api/account/blocks/${veraId}`, as.boris);
    assert.deepStrictEqual(await names('vera'), ['Boris']);
    // «Меня видно другим» выключено — не видно ничего, и прогресса тоже, в обе стороны; свой выбор «Показывать» остаётся
    await put('boris', { visible: false });
    assert.deepStrictEqual(await names('vera'), [], 'невидимый Борис не показан');
    assert.deepStrictEqual(await friends('boris'), { me: { share: 'on' }, offer: false, friends: [] }, 'и сам чужого не видит');
    await put('boris', { visible: true });
    assert.deepStrictEqual(await names('vera'), ['Boris']);

    // Выборы: у Веры по-русски, у Бориса по-английски на тех же ключах; Борис выбрал вторые варианты
    await ask('vera', 'k1', 'Помочь?', ['Да', 'Нет']);
    await ask('boris', 'k1', 'Help?', ['Yes', 'No']);
    await post('boris', { kind: 'choice', label: 'Help?', answer: 'No', key: 'k1', i: 1, line: 'runbor01' });
    // Вопрос, который встречал только Борис, Вере не нужен: чужих вопросов она не видит
    await ask('boris', 'k2', 'Only Boris', ['Left', 'Right']);
    await post('boris', { kind: 'choice', label: 'Only Boris', answer: 'Left', key: 'k2', i: 0, line: 'runbor01' });
    // Условный список: у Веры [A,B,C], у Бориса [A,C] и выбран C — это третий вариант Веры, а не второй
    await ask('vera', 'k3', 'Pick', ['A', 'B', 'C']);
    await ask('boris', 'k3', 'Pick', ['A', 'C']);
    await post('boris', { kind: 'choice', label: 'Pick', answer: 'C', key: 'k3', i: 1, line: 'runbor01' });
    // Другой язык и другое число вариантов — имени нет
    await ask('vera', 'k4', 'Ну?', ['Да', 'Нет', 'Может']);
    await ask('boris', 'k4', 'Well?', ['Yes', 'No']);
    await post('boris', { kind: 'choice', label: 'Well?', answer: 'No', key: 'k4', i: 1, line: 'runbor01' });
    // Вопрос без ключа (старая игра) в карту не попадает
    await post('boris', { kind: 'choice', label: 'Без ключа', answer: 'Да', line: 'runbor01' });
    assert.deepStrictEqual(await picks('vera'), { people: ['Boris'], picks: { k1: { 1: [0] }, k3: { 2: [0] } } });
    // /choices самой Веры без номеров на экране
    const own = (await call('GET', `/api/journal/${SAVE_GAME}/choices`, as.vera)).data;
    assert.ok(own.every((q) => q.options.every((o) => !('ix' in o))));
    // Вера не показывает прогресс — пусто, и данные Бориса не читаются
    await put('vera', { share: false });
    assert.deepStrictEqual(await picks('vera'), { people: [], picks: {} });
    await put('vera', { share: true });

    // Борису закрыта эта игра, потом закрыт сам — в списке его нет
    await call('PUT', `/api/users/${borisId}/games`, { json: { limited: true, games: [] } });
    assert.deepStrictEqual(await names('vera'), []);
    assert.deepStrictEqual(await picks('vera'), { people: [], picks: {} });
    await call('PUT', `/api/users/${borisId}/games`, { json: { limited: false, games: [] } });
    assert.deepStrictEqual(await names('vera'), ['Boris']);
    assert.strictEqual((await call('POST', `/api/users/${borisId}/state`, { json: { state: 'locked' } })).status, 200);
    assert.deepStrictEqual(await names('vera'), []);
    await call('POST', `/api/users/${borisId}/state`, { json: { state: '' } });
    // Игра скрыта от Веры — оба маршрута отвечают 404 раньше сервиса
    await call('PUT', `/api/users/${veraId}/games`, { json: { limited: true, games: [] } });
    for (const p of ['friends', 'choices/friends']) assert.strictEqual((await call('GET', `/api/journal/${SAVE_GAME}/${p}`, as.vera)).status, 404, p);
});
// --- Прохождения ---
test('Прохождения игрока: через сервер игр — start/line/again, /lines, ?line=now, ?seen=1, /choices с runs, /marks с run, /saves/history с run, /unlocked с телом и без; у каждого человека своё', async (t) => {
    const { send, keys, as, veraId, savesRoot } = await savesSetup(t);
    const A = 'runaaaa1';
    const B = 'runbbbb2';
    const post = (who, body) => send('POST', `/journal/${keys[who]}/${SAVE_GAME}`, body);
    const get = async (who, tail = '') => (await call('GET', `/api/journal/${SAVE_GAME}${tail}`, as[who])).data;

    // Вера: два прохождения, во втором те же карта и сцена
    assert.strictEqual((await post('vera', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 2, line: A })).status, 200);
    assert.strictEqual((await post('vera', { kind: 'map', label: 'Лес', mapId: 3, playtime: 5, line: A })).status, 200);
    assert.strictEqual((await post('vera', { kind: 'scene', label: 'Раз', key: '3:1:1', playtime: 9, line: A })).status, 200);
    assert.strictEqual((await post('vera', { kind: 'start', how: 'bad', label: 'x', line: A })).status, 400, 'вид разрыва неизвестен');
    assert.strictEqual((await post('vera', { kind: 'start', how: 'new', label: 'Лес', mapId: 3, playtime: 1, line: B })).status, 200);
    const again = JSON.parse((await post('vera', { kind: 'map', label: 'Лес', mapId: 3, playtime: 4, line: B })).body);
    assert.strictEqual(again.again, true);
    await post('vera', { kind: 'scene', label: 'Раз', key: '3:1:1', playtime: 8, line: B });

    const lines = await get('vera', '/lines');
    assert.deepStrictEqual([lines.now, lines.lines.map((l) => [l.id, l.n, l.count])], [B, [[B, 2, 2], [A, 1, 2]]]);
    assert.deepStrictEqual((await get('vera', '?line=now')).map((e) => e.line), [B, B, B]);
    assert.deepStrictEqual((await get('vera', `?line=${A}`)).filter((e) => e.kind === 'scene').map((e) => !!e.again), [false]);
    const seen = await get('vera', '?seen=1');
    assert.ok(seen.every((e) => !e.id) && seen.some((e) => e.kind === 'scene' && e.key === '3:1:1') && seen.some((e) => e.kind === 'map' && e.mapId === 3));
    assert.strictEqual(seen.filter((e) => e.kind === 'scene').length, 1, 'одна сцена на оба прохождения');

    // Выборы: ответ в каждом прохождении, номера у вариантов, ответ текущего — now
    await send('POST', `/journal/${keys.vera}/${SAVE_GAME}/ask`, { key: 'm1e1p0:1', label: 'Помочь ей?', options: ['Да', 'Нет'] });
    await post('vera', { kind: 'choice', label: 'Помочь ей?', answer: 'Да', key: 'm1e1p0:1', i: 0, playtime: 10, line: A });
    await post('vera', { kind: 'choice', label: 'Помочь ей?', answer: 'Нет', key: 'm1e1p0:1', i: 1, playtime: 11, line: B });
    const [q] = await get('vera', '/choices');
    assert.deepStrictEqual(q.options.map((o) => [o.text, o.runs, !!o.now]), [['Да', [1], false], ['Нет', [2], true]]);
    assert.strictEqual(q.pointRun, undefined, 'развилки нет — и номера нет');

    // Метка «Открыть все сцены»: с телом — в прохождение A, без тела — в текущее (B)
    assert.strictEqual((await send('POST', `/journal/${keys.vera}/${SAVE_GAME}/unlocked`, { line: A })).status, 200);
    assert.strictEqual((await send('POST', `/journal/${keys.vera}/${SAVE_GAME}/unlocked`)).status, 200);
    const unlocked = JSON.parse(fs.readFileSync(path.join(savesRoot, '.people', veraId, '.journal', SAVE_GAME, 'unlocked.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(unlocked.lines).sort(), [A, B]);

    // Моменты и сейвы: «Прохождение N» из самого момента и сейва
    assert.strictEqual((await send('POST', `/marks/${keys.vera}/${SAVE_GAME}`, { label: 'M', map: 'Map', value: '{}', thumb: JPG, playtime: 12, line: B })).status, 200);
    assert.deepStrictEqual((await call('GET', `/api/marks/${SAVE_GAME}`, as.vera)).data.map((m) => m.run), [2]);
    const slot = encodeURIComponent('RPG File1');
    const save = JSON.stringify({ system: { _framesOnSave: 600, _rpgLine: A }, party: { _gold: 1 }, map: { _mapId: 0 }, actors: { _data: [] } });
    assert.strictEqual((await send('POST', `/saves/${keys.vera}/${SAVE_GAME}/${slot}`, { value: save, updatedAt: 1000 })).status, 200);
    assert.strictEqual((await call('GET', `/api/saves/history/${SAVE_GAME}`, as.vera)).data.slots[0].current.summary.run, 1);

    // Борис и владелец своих прохождений не видят: у них пусто, а запись Веры им не открывается
    for (const who of ['boris', 'owner']) {
        assert.deepStrictEqual(await get(who, '/lines'), { now: '', lines: [] }, who);
        assert.deepStrictEqual(await get(who, '?seen=1'), [], who);
        assert.deepStrictEqual((await call('GET', `/api/marks/${SAVE_GAME}`, as[who])).data, [], who);
    }
    await send('POST', `/journal/${keys.boris}/${SAVE_GAME}`, { kind: 'map', label: 'Свой', mapId: 9, playtime: 3, line: 'borisrun1' });
    assert.deepStrictEqual((await get('boris', '/lines')).lines.map((l) => l.n), [1]);
    assert.deepStrictEqual((await get('vera', '/lines')).lines.map((l) => l.n), [2, 1], 'у Веры по-прежнему свои');
});
// --- Прохождения: конец ---
// --- Кто есть кто ---
test('кто есть кто: правка (соединить, пол, главный кадр) — только владельцу, ключи проверяются; «Её страница» — и человеку, неверный человек — 400; параметры описаний сами — в «Настройках»', async (t) => {
  t.after(dropUsers);
  await addUser('Pia', 'pia-pass-1');
  const pia = cookieFrom(await loginAs('Pia', 'pia-pass-1')).value;
  // Правка: владельцу — проверка тела до чтения игры (400), человеку — замок (403)
  for (const json of [{ join: { x: true } }, { join: { a3: 'yes' } }, { join: { a2: true } }, { join: [] }, { gender: 'x' }, { apart: { a3: 1 } }]) {
    assert.strictEqual((await call('PUT', `/api/people/${GAME}/a2`, { json })).status, 400, JSON.stringify(json));
    assert.deepStrictEqual((await call('PUT', `/api/people/${GAME}/a2`, { ...withCookie(pia), json })).data.reason, 'owner-only');
  }
  assert.strictEqual((await call('PUT', `/api/people/${GAME}/a2`, { json: { join: { a3: true }, gender: 'f' } })).status, 404, 'тело годится — дальше «нет такого человека» (игры на диске нет)');
  assert.strictEqual((await call('PUT', `/api/people/${GAME}/a2`, { json: { gender: null } })).status, 404);
  for (const json of [{}, { f: 5, k: 'x' }, { f: 'b.png' }, { f: 'b.png', k: '' }]) assert.strictEqual((await call('PUT', `/api/people/${GAME}/a2/main`, { json })).status, 400, JSON.stringify(json));
  assert.strictEqual((await call('PUT', `/api/people/${GAME}/Z9/main`, { json: { f: null } })).status, 400, 'кривой человек');
  assert.strictEqual((await call('PUT', `/api/people/${GAME}/a2/main`, { json: { f: null } })).status, 404);
  assert.strictEqual((await call('PUT', `/api/people/${GAME}/a2/main`, { ...withCookie(pia), json: { f: null } })).data.reason, 'owner-only');
  // «Её страница»: можно и человеку; кривой ключ — 400, неизвестная игра — 404, игры на диске нет — «нет такого человека»
  for (const who of [undefined, pia]) {
    const opt = who ? withCookie(who) : {};
    assert.strictEqual((await call('GET', `/api/people/${GAME}/Z9/scenes`, opt)).status, 400);
    assert.strictEqual((await call('GET', `/api/people/NoSuchGame/a2/scenes`, opt)).status, 404);
    assert.strictEqual((await call('GET', `/api/people/${GAME}/a2/scenes`, opt)).status, 404);
  }
  // Параметры описаний сами: переключатель и дневной предел — в «Настройках», с проверкой границ
  const { option } = require('./src/utils/options.js');
  t.after(async () => { for (const name of ['people_llm', 'people_daily_cents']) await call('POST', '/api/settings/options', { json: { name, value: null } }); });
  assert.strictEqual(option('people_llm'), true, 'по умолчанию включено');
  assert.strictEqual((await call('POST', '/api/settings/options', { json: { name: 'people_llm', value: false } })).status, 200);
  assert.strictEqual(option('people_llm'), false);
  assert.strictEqual((await call('POST', '/api/settings/options', { json: { name: 'people_daily_cents', value: 25 } })).status, 200);
  assert.strictEqual(option('people_daily_cents'), 25);
  assert.strictEqual((await call('POST', '/api/settings/options', { json: { name: 'people_daily_cents', value: 0 } })).status, 400);
  assert.deepStrictEqual([(await call('GET', '/api/settings')).data.options.people_daily_cents.value, (await call('GET', '/api/settings', withCookie(pia))).status], [25, 403]);
});
// --- Кто есть кто: конец ---
// --- Помощник разбора картинок: ключ открывает только свои маршруты ---
// Маршруты до requireAuth — открытые без куки, и их список в тесте явный: новый маршрут без входа должен появиться здесь осознанно
const OPEN_ROUTES = [
    'GET /api/setup/status', 'POST /api/setup/init', 'POST /api/login', 'GET /api/me', 'POST /api/lock/verify', 'POST /api/lock/pin', 'DELETE /api/lock/pin',
    'POST /api/logout', 'POST /api/account/password', 'POST /api/relay/pair', 'GET /api/relay/pair/:request', 'DELETE /api/relay/pair/:request',
    'DELETE /api/relay/pair', 'POST /api/relay/login', 'GET /api/relay/files', 'GET /api/relay/file', 'DELETE /api/relay/file',
    'POST /api/helper/hello', 'POST /api/helper/lease', 'POST /api/helper/lease/:lease/results', 'POST /api/helper/lease/:lease([0-9a-f]{4,64})/frame/:n(\\d{1,6})', 'POST /api/helper/lease/:lease/return', 'GET /api/helper/models/:name',
    'POST /api/deploy/gate',
];
// Все маршруты приложения: [метод, путь]. Адрес вложенного роутера восстанавливаем из регулярки слоя Express 4
function appRoutes() {
    const { requireAuth } = require('./src/routes/auth.js');
    const mountOf = (l) => (l.regexp.fast_slash ? '' : l.regexp.source.replace(/^\^/, '').replace(/\\\/\?\(\?=\\\/\|\$\)$/, '').replace(/\\\//g, '/').replace(/\(\?:\(\[\^\\\/\]\+\?\)\)/g, ':x'));
    const out = [];
    let closed = false;
    const walk = (stack, prefix) => {
        for (const l of stack) {
            if (l.handle === requireAuth && !prefix) closed = true;
            if (l.route) {
                for (const m of Object.keys(l.route.methods)) out.push({ method: m.toUpperCase(), path: prefix + (typeof l.route.path === 'string' ? l.route.path : '/:x'), closed });
            } else if (l.name === 'router' && l.handle.stack) walk(l.handle.stack, prefix + mountOf(l));
        }
    };
    walk(app._router.stack, '');
    return out;
}
test('сценарий помощника: подписанный ключ открывает только /api/helper — остальные маршруты 401/403, открытые без входа — по явному списку; обычный человек на /api/settings/helpers — 403', async (t) => {
    const P = require('./src/helper/protocol.js');
    const helpers = require('./src/services/helpers.js');
    const { id, key } = await helpers.create({ name: 'Тест', kind: 'cpu' });
    t.after(async () => { await dbService.get().run('DELETE FROM analysis_helpers WHERE id = ?', [id]); });
    const { secret } = P.parseKey(key);
    const signed = (method, p, body = '') => {
        const time = String(Date.now());
        const nonce = require('crypto').randomBytes(12).toString('base64url');
        return { 'x-mimikin-helper': id, 'x-mimikin-time': time, 'x-mimikin-nonce': nonce, 'x-mimikin-sign': P.signRequest(secret, { method, path: p, time, nonce, body }) };
    };
    // Открытые без входа маршруты — ровно по списку (маршруты помощника — только после проверки подписи)
    const routes = appRoutes();
    assert.deepStrictEqual(routes.filter((r) => !r.closed).map((r) => `${r.method} ${r.path}`).sort(), [...OPEN_ROUTES].sort());
    let checked = 0;
    for (const r of routes.filter((x) => x.closed && x.path.startsWith('/api/'))) {
        const p = r.path.replace(/:[A-Za-z]+/g, 'x').replace(/\*/g, 'x').replace(/\([^)]*\)/g, '');
        const res = await call(r.method === 'ALL' ? 'GET' : r.method, p, { auth: false, headers: signed(r.method === 'ALL' ? 'GET' : r.method, p) });
        assert.ok([401, 403].includes(res.status), `${r.method} ${p}: ${res.status}`);
        checked++;
    }
    assert.ok(checked > 100, `обошли ${checked} маршрутов`);
    // А свои — открывает, без куки
    const hello = await call('POST', '/api/helper/hello', { auth: false, json: {}, headers: signed('POST', '/api/helper/hello', '{}') });
    assert.notStrictEqual(hello.status, 401, 'подписанный запрос на свой маршрут проходит проверку');
    // Тот же ключ как «Authorization» или кука общий вход не открывает
    assert.strictEqual((await call('GET', '/api/settings', { auth: false, headers: { authorization: `Bearer ${key}`, cookie: `${COOKIE}=${key}` } })).status, 401);
    // Обычный человек: список, создание, новая команда, пауза, отзыв — owner-only
    t.after(dropUsers);
    await addUser('Vera', 'vera-pass-1');
    const vera = cookieFrom(await loginAs('vera', 'vera-pass-1')).value;
    for (const [m, p, json] of [['GET', '/api/settings/helpers'], ['POST', '/api/settings/helpers', { address: 'http://192.168.1.2' }], ['POST', `/api/settings/helpers/${id}/command`, { address: 'http://192.168.1.2' }],
        ['POST', `/api/settings/helpers/${id}/pause`, { paused: true }], ['DELETE', `/api/settings/helpers/${id}`]]) {
        const res = await call(m, p, { ...withCookie(vera), json });
        assert.deepStrictEqual([res.status, res.data?.reason], [403, 'owner-only'], `${m} ${p}`);
    }
    assert.deepStrictEqual((await dbService.get().get('SELECT paused, revoked_at FROM analysis_helpers WHERE id = ?', [id])), { paused: 0, revoked_at: 0 }, 'ничего не изменилось');
    // Владельцу — можно
    const list = await call('GET', '/api/settings/helpers');
    assert.strictEqual(list.status, 200);
    assert.ok(list.data.helpers.some((h) => h.id === id));
});
test('сценарий помощника: галочка «не из домашней сети» у ключа — по умолчанию выключена, ставит её владелец', async (t) => {
    const created = await call('POST', '/api/settings/helpers', { json: { name: 'Вне дома', gpu: false, address: 'https://mimikin.example.org' } });
    assert.strictEqual(created.status, 200);
    const { id } = created.data;
    t.after(async () => { await dbService.get().run('DELETE FROM analysis_helpers WHERE id = ?', [id]); });
    const outside = async () => (await call('GET', '/api/settings/helpers')).data.helpers.find((h) => h.id === id).outside;
    assert.strictEqual(await outside(), false);
    assert.strictEqual((await call('POST', `/api/settings/helpers/${id}/outside`, { json: { outside: true } })).status, 200);
    assert.strictEqual(await outside(), true);
    assert.strictEqual((await call('POST', `/api/settings/helpers/${id}/outside`, { json: { outside: false } })).status, 200);
    assert.strictEqual(await outside(), false);
    assert.strictEqual((await call('POST', '/api/settings/helpers/00000000/outside', { json: { outside: true } })).status, 404);
});
test('сценарий помощника: резервная копия без секрета ключа; после восстановления на новом сервере — «Ключ не восстановлен»', { skip: !hasSevenZip() && 'нет 7zz' }, async (t) => {
    const db = dbService.get();
    const created = await call('POST', '/api/settings/helpers', { json: { name: 'Игровой ПК', gpu: true, address: 'http://192.168.1.20' } });
    assert.strictEqual(created.status, 200, JSON.stringify(created.data));
    const { id } = created.data;
    t.after(async () => { await db.run('DELETE FROM analysis_helpers WHERE id = ?', [id]); });
    const backup = await call('GET', '/api/backup');
    assert.strictEqual(backup.status, 200);
    // Строка живёт с запечатанным секретом, а в копии её секрета нет — ни явного, ни запечатанного
    const sealed = (await db.get('SELECT secret FROM analysis_helpers WHERE id = ?', [id])).secret;
    assert.ok(sealed.startsWith('enc1:'));
    assert.strictEqual(backup.raw.includes(Buffer.from(created.data.key.split('.')[2])), false);
    // Как на новом сервере: такой строки здесь нет
    await db.run('DELETE FROM analysis_helpers WHERE id = ?', [id]);
    const res = await upload('/api/backup/restore', 'backup', 'copy.zip', backup.raw);
    assert.strictEqual(res.status, 200, JSON.stringify(res.data));
    const row = await db.get('SELECT name, kind, secret FROM analysis_helpers WHERE id = ?', [id]);
    assert.deepStrictEqual({ ...row }, { name: 'Игровой ПК', kind: 'gpu', secret: '' }, 'строка вернулась без секрета');
    const list = (await call('GET', '/api/settings/helpers')).data.helpers.find((h) => h.id === id);
    assert.strictEqual(list.state, 'nokey');
    // «Новая команда» возвращает ключ строке
    const again = await call('POST', `/api/settings/helpers/${id}/command`, { json: { address: 'http://192.168.1.20' } });
    assert.strictEqual(again.status, 200);
    assert.strictEqual((await call('GET', '/api/settings/helpers')).data.helpers.find((h) => h.id === id).state, 'never');
});

// --- Копии по расписанию (services/backups.js, routes/backup.js): список, пароль, второе место, проверка ---
const bkp = require('./src/services/backups.js');
const execFileSync = require('child_process').execFileSync;
const listArchive = (file, pw = 'none-given') => execFileSync('7zz', ['l', '-ba', '-slt', `-p${pw}`, file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    .split('\n').filter((l) => l.startsWith('Path = ')).map((l) => l.slice(7).trim());
// Каждый тест копий начинает с пустой папки _backups и без записанных состояний; пароль копий и второе место — как было
const resetBackups = async () => {
    fs.rmSync(path.join(root, '_backups'), { recursive: true, force: true });
    await dbService.get().run("DELETE FROM settings WHERE key IN ('backup_place', 'backup_state', 'backup_check')");
    bkp.deps.isMount = null;
    bkp.deps.probe = null;
    bkp.deps.mark = null;
};
const setBackupPassword = async (key) => (await call('POST', '/api/settings/backup', { json: { key } })).status;
test('копии: zip без пароля, 7z с паролем (без него не открыть); свои обложки внутри, больше 2 МБ — нет', { skip: !hasSevenZip() && 'нет 7zz' }, async (t) => {
    await resetBackups();
    const db = dbService.get();
    const media = path.join(root, '_media', GAME);
    fs.mkdirSync(media, { recursive: true });
    fs.writeFileSync(path.join(media, 'cover_custom_111.png'), PNG);
    fs.mkdirSync(path.join(root, '_media', 'Cover_Big'), { recursive: true });
    fs.writeFileSync(path.join(root, '_media', 'Cover_Big', 'cover-0123456789.jpg'), Buffer.alloc(3 * 1024 * 1024, 1));
    const before = (await db.get('SELECT cover FROM games WHERE id = ?', [GAME])).cover;
    await db.run('UPDATE games SET cover = ? WHERE id = ?', [`_media/${GAME}/cover_custom_111.png`, GAME]);
    await db.run("INSERT OR REPLACE INTO games (id, title, cover) VALUES ('Cover_Big', 'Cover Big', '_media/Cover_Big/cover-0123456789.jpg')");
    t.after(async () => {
        await db.run('UPDATE games SET cover = ? WHERE id = ?', [before, GAME]);
        await db.run("DELETE FROM games WHERE id = 'Cover_Big'");
        fs.rmSync(path.join(root, '_media', 'Cover_Big'), { recursive: true, force: true });
        fs.rmSync(path.join(media, 'cover_custom_111.png'), { force: true });
        await setBackupPassword('');
    });
    await setBackupPassword('');
    const plain = await call('GET', '/api/backup');
    assert.match(plain.headers['content-disposition'], /\.zip"/);
    const zip = path.join(os.tmpdir(), `bk-${process.pid}.zip`);
    fs.writeFileSync(zip, plain.raw);
    const names = listArchive(zip);
    assert.ok(names.includes(`_media/${GAME}/cover_custom_111.png`), 'своя обложка в копии');
    assert.ok(!names.some((n) => n.includes('Cover_Big')), 'обложка больше 2 МБ не идёт');
    assert.ok(names.includes('library.db') && names.includes('games.txt'));
    fs.rmSync(zip);

    assert.strictEqual(await setBackupPassword('long-enough-pass'), 200);
    const locked = await call('GET', '/api/backup');
    assert.match(locked.headers['content-disposition'], /\.7z"/);
    const z7 = path.join(os.tmpdir(), `bk-${process.pid}.7z`);
    fs.writeFileSync(z7, locked.raw);
    assert.throws(() => listArchive(z7, 'wrong-password'), /./, 'без пароля имена не видны');
    assert.throws(() => listArchive(z7), /./);
    assert.ok(listArchive(z7, 'long-enough-pass').includes('library.db'));
    fs.rmSync(z7);
});
test('копии: список — только свои файлы; скачать как лежит; чужое имя и «..» — 400; ротация чужое не трогает', { skip: !hasSevenZip() && 'нет 7zz' }, async (t) => {
    await resetBackups();
    t.after(resetBackups);
    await setBackupPassword('');
    const dir = path.join(root, '_backups');
    const made = await call('POST', '/api/backup/copies');
    assert.strictEqual(made.status, 200, JSON.stringify(made.data));
    assert.match(made.data.made.name, /^mimikin-backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.zip$/);
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'mine');
    fs.writeFileSync(path.join(dir, 'mimikin-backup_2026-11-17_03-00.zip.part'), 'half');
    const list = await call('GET', '/api/backup/copies');
    assert.deepStrictEqual(list.data.copies.map((c) => [c.name, c.here, c.second, c.locked]), [[made.data.made.name, true, false, false]]);
    assert.deepStrictEqual([list.data.auto, list.data.password, list.data.last.ok, list.data.last.name], [true, false, true, made.data.made.name]);
    const got = await call('GET', `/api/backup/copies/${made.data.made.name}`);
    assert.strictEqual(got.status, 200);
    assert.ok(got.raw.equals(fs.readFileSync(path.join(dir, made.data.made.name))), 'файл как лежит');
    for (const bad of ['..', 'notes.txt', 'evil.zip', `${made.data.made.name}.part`]) {
        assert.strictEqual((await call('GET', `/api/backup/copies/${bad}`)).status, 400, bad);
        assert.strictEqual((await call('POST', `/api/backup/copies/${bad}/restore`, { json: {} })).status, 400, bad);
    }
    assert.strictEqual((await call('GET', '/api/backup/copies/mimikin-backup_2020-01-01_00-00.zip')).status, 404);
    // Ротация: старые копии по давним датам уходят, чужое и недописанное остаётся
    for (const day of ['2024-01-01', '2024-01-02', '2024-01-03']) fs.writeFileSync(path.join(dir, `mimikin-backup_${day}_03-00.zip`), 'old');
    fs.writeFileSync(path.join(dir, 'mimikin-backup_2024-01-01_04-00.zip'), 'old');
    await bkp.rotate(dir, new Set());
    assert.ok(fs.existsSync(path.join(dir, 'notes.txt')) && fs.existsSync(path.join(dir, 'mimikin-backup_2026-11-17_03-00.zip.part')));
    assert.ok(!fs.existsSync(path.join(dir, 'mimikin-backup_2024-01-01_03-00.zip')), 'две за день — ранняя ушла');
    assert.ok(fs.existsSync(path.join(dir, made.data.made.name)), 'новейшая цела');
    // Не из папки _backups и не по шаблону — не отдаётся даже при подмене в имени
    assert.strictEqual((await call('GET', `/api/backup/copies/..%2F${made.data.made.name}`)).status, 400);
    assert.strictEqual((await call('GET', '/api/backup/copies', { auth: false })).status, 401);
});
test('копии: восстановление из лежащей копии — файл цел, список вернувшихся, обложка возвращается и не перезаписывается, база в корзине', { skip: !hasSevenZip() && 'нет 7zz' }, async (t) => {
    await resetBackups();
    await setBackupPassword('');
    const db = dbService.get();
    const media = path.join(root, '_media', GAME);
    const coverFile = path.join(media, 'cover_custom_222.png');
    fs.mkdirSync(media, { recursive: true });
    fs.writeFileSync(coverFile, PNG);
    const was = await db.get('SELECT cover, rating, link FROM games WHERE id = ?', [GAME]);
    await db.run("UPDATE games SET cover = ?, rating = 2, link = 'https://moon-studio.itch.io/nine' WHERE id = ?", [`_media/${GAME}/cover_custom_222.png`, GAME]);
    t.after(async () => {
        await db.run('UPDATE games SET cover = ?, rating = ?, link = ? WHERE id = ?', [was.cover, was.rating, was.link, GAME]);
        fs.rmSync(coverFile, { force: true });
        await resetBackups();
    });
    const made = (await call('POST', '/api/backup/copies')).data.made;
    const file = path.join(root, '_backups', made.name);
    const bytes = fs.readFileSync(file);
    // После копии: оценка другая, файл обложки пропал
    await db.run('UPDATE games SET rating = 5 WHERE id = ?', [GAME]);
    fs.rmSync(coverFile);
    const res = await call('POST', `/api/backup/copies/${made.name}/restore`, { json: {} });
    assert.strictEqual(res.status, 200, JSON.stringify(res.data));
    assert.ok(fs.readFileSync(file).equals(bytes), 'файл копии из списка цел');
    assert.strictEqual((await db.get('SELECT rating FROM games WHERE id = ?', [GAME])).rating, 2);
    assert.ok(res.data.covers >= 1 && fs.existsSync(coverFile), 'обложка вернулась из копии');
    const item = res.data.items.find((i) => i.id === GAME);
    assert.deepStrictEqual([item.there, item.cover, item.link, typeof item.title, item.saves >= 0], [true, `_media/${GAME}/cover_custom_222.png`, 'https://moon-studio.itch.io/nine', 'string', true]);
    assert.ok(Array.isArray(res.data.items) && typeof res.data.people === 'number');
    assert.deepStrictEqual(res.data.items.map((i) => i.title), [...res.data.items.map((i) => i.title)].sort((a, b) => a.localeCompare(b)), 'по названию');
    assert.ok(fs.existsSync(path.join(root, '_trash', res.data.keptKey)) || res.data.keptKey, 'база до восстановления — в корзине');
    // Своя обложка, которая уже лежит, главнее: второй раз файл не перезаписывается
    fs.writeFileSync(coverFile, 'changed');
    assert.strictEqual((await call('POST', `/api/backup/copies/${made.name}/restore`, { json: {} })).status, 200);
    assert.strictEqual(fs.readFileSync(coverFile, 'utf8'), 'changed');
    assert.ok(fs.readFileSync(file).equals(bytes));
});
test('копии: пароль A при копии, B теперь — 400 backup-password; с паролем A — 200', { skip: !hasSevenZip() && 'нет 7zz' }, async (t) => {
    await resetBackups();
    t.after(async () => { await setBackupPassword(''); await resetBackups(); });
    assert.strictEqual(await setBackupPassword('password-of-the-A'), 200);
    const made = (await call('POST', '/api/backup/copies')).data.made;
    assert.match(made.name, /\.7z$/);
    assert.strictEqual(await setBackupPassword('password-of-the-B'), 200);
    const wrong = await call('POST', `/api/backup/copies/${made.name}/restore`, { json: {} });
    assert.deepStrictEqual([wrong.status, wrong.data.reason], [400, 'backup-password']);
    const wrongToo = await call('POST', `/api/backup/copies/${made.name}/restore`, { json: { password: 'nope-nope-nope' } });
    assert.strictEqual(wrongToo.data.reason, 'backup-password');
    const ok = await call('POST', `/api/backup/copies/${made.name}/restore`, { json: { password: 'password-of-the-A' } });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.data));
    assert.ok(fs.existsSync(path.join(root, '_backups', made.name)));
    // Присланный пароль нигде не хранится
    assert.ok(!JSON.stringify(await call('GET', '/api/backup/copies')).includes('password-of-the-A'));
    assert.ok(!(await dbService.get().all('SELECT value FROM settings')).some((r) => String(r.value).includes('password-of-the-A')));
});
test('копии: второе место — не точка монтирования, без метки, без пароля, с меткой; сверка файла; чужая метка и «Взять»', { skip: !hasSevenZip() && 'нет 7zz' }, async (t) => {
    await resetBackups();
    const place = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-place-'));
    t.after(async () => { await setBackupPassword(''); await resetBackups(); fs.rmSync(place, { recursive: true, force: true }); });
    const post = (json) => call('POST', '/api/backup/place', { json });
    const files = () => fs.readdirSync(place).filter((n) => !n.startsWith('.'));

    // Обычная папка, не диск: «не подключено», ничего не пишется — и когда включено
    await setBackupPassword('long-enough-pass');
    let res = await post({ path: place, on: true });
    assert.strictEqual(res.data.place.state, 'not-mounted');
    assert.strictEqual((await call('POST', '/api/backup/copies')).data.made.second.why, 'not-mounted');
    assert.deepStrictEqual(fs.readdirSync(place), [], 'туда не писали ничего, даже метку');

    bkp.deps.isMount = async (dir) => dir === place;
    // Без пароля во второе место не пишем
    await setBackupPassword('');
    res = await post({ path: place, on: true });
    assert.strictEqual(res.data.place.state, 'needs-password');
    assert.strictEqual((await call('POST', '/api/backup/copies')).data.made.second.why, 'needs-password');
    assert.deepStrictEqual(files(), []);

    // С паролем: метка ставится сразу, копия записана и сверена, недописанных нет
    await setBackupPassword('long-enough-pass');
    res = await post({ path: place, on: true });
    assert.strictEqual(res.data.place.state, 'ok');
    const mark = fs.readFileSync(path.join(place, '.mimikin-place'), 'utf8').trim();
    assert.match(mark, /^[0-9a-f]{24}$/);
    const made = (await call('POST', '/api/backup/copies')).data.made;
    assert.deepStrictEqual(made.second, { ok: true, why: '' });
    assert.ok(fs.readFileSync(path.join(place, made.name)).equals(fs.readFileSync(path.join(root, '_backups', made.name))), 'то же содержимое');
    assert.ok(!fs.readdirSync(place).some((n) => n.endsWith('.part')));
    const snap = (await call('GET', '/api/backup/copies')).data;
    assert.deepStrictEqual(snap.copies.map((c) => [c.name, c.here, c.second]), [[made.name, true, true]]);
    assert.strictEqual(snap.last.second.ok, true);

    // Метка пропала — диск не на месте: не пишем
    fs.rmSync(path.join(place, '.mimikin-place'));
    assert.strictEqual((await call('GET', '/api/backup/copies')).data.place.state, 'missing-mark');
    const n = files().length;
    assert.strictEqual((await call('POST', '/api/backup/copies')).data.made.second.why, 'missing-mark');
    assert.strictEqual(files().length, n);
    // Метка другой библиотеки: не пишем, «Взять эту папку» принимает её; список копий видно и до этого
    fs.writeFileSync(path.join(place, '.mimikin-place'), 'someone-elses-library\n');
    assert.strictEqual((await call('GET', '/api/backup/copies')).data.place.state, 'foreign-mark');
    assert.strictEqual((await call('POST', '/api/backup/copies')).data.made.second.why, 'foreign-mark');
    // Взять чужую папку = записать в неё НОВУЮ метку: прежняя библиотека увидит чужую и перестанет писать и стирать
    assert.strictEqual((await post({ adopt: true })).data.place.state, 'ok');
    const taken = fs.readFileSync(path.join(place, '.mimikin-place'), 'utf8').trim();
    assert.match(taken, /^[0-9a-f]{24}$/);
    assert.notStrictEqual(taken, 'someone-elses-library');
    assert.strictEqual((await call('POST', '/api/backup/copies')).data.made.second.ok, true);
    // Метки в папке нет, а в настройках осталась старая (новый диск на прежнем месте): «Взять» не упирается в 400, метка ставится заново
    fs.rmSync(path.join(place, '.mimikin-place'));
    assert.strictEqual((await call('GET', '/api/backup/copies')).data.place.state, 'missing-mark');
    const fresh = await post({ adopt: true });
    assert.strictEqual(fresh.status, 200, JSON.stringify(fresh.data));
    assert.strictEqual(fresh.data.place.state, 'ok');
    assert.match(fs.readFileSync(path.join(place, '.mimikin-place'), 'utf8').trim(), /^[0-9a-f]{24}$/);
    // Метка — только обычный файл: ссылка на её месте не читается, а запись в папку не идёт
    fs.rmSync(path.join(place, '.mimikin-place'));
    fs.symlinkSync('/etc/hostname', path.join(place, '.mimikin-place'));
    assert.notStrictEqual((await call('GET', '/api/backup/copies')).data.place.state, 'ok');
    fs.rmSync(path.join(place, '.mimikin-place'));
    assert.strictEqual((await post({ adopt: true })).data.place.state, 'ok');
    // Пароль, с которым собрана копия, а не нынешний: копию без пароля сюда не кладём, даже если пароль задали пока она собиралась
    assert.strictEqual((await bkp.placeInfo({ password: '' })).state, 'needs-password');
    assert.strictEqual((await bkp.placeInfo({ password: 'x' })).state, 'ok');
    // Остаток прошлой записи (.part старше суток) убирает следующий проход, чужие .part и свежие — нет
    const stale = path.join(place, 'mimikin-backup_2026-01-01_00-00.zip.part');
    fs.writeFileSync(stale, 'x');
    fs.utimesSync(stale, new Date(Date.now() - 3 * 86400e3), new Date(Date.now() - 3 * 86400e3));
    await bkp.tick();
    assert.ok(!fs.existsSync(stale));
    // Повисшая сетевая папка (нет ответа за срок): не подключено, список и запись её не трогают
    const [oldProbe, oldMs] = [bkp.deps.probe, bkp.deps.probeMs];
    bkp.deps.probe = () => new Promise(() => {});
    bkp.deps.probeMs = 30;
    try {
        const hung = (await call('GET', '/api/backup/copies')).data;
        assert.strictEqual(hung.place.state, 'not-mounted');
        assert.ok(hung.copies.every((c) => !c.second));
        const wrote = files().length;
        assert.strictEqual((await call('POST', '/api/backup/copies')).data.made.second.why, 'not-mounted');
        assert.strictEqual(files().length, wrote);
    } finally {
        bkp.deps.probe = oldProbe;
        bkp.deps.probeMs = oldMs;
    }

    // Путь — только полный; из .env главнее
    assert.strictEqual((await post({ path: 'relative/dir' })).data.reason, 'backup-place-path');
    process.env.BACKUP_PLACE = place;
    assert.strictEqual((await post({ path: '/somewhere' })).data.reason, 'backup-place-env');
    delete process.env.BACKUP_PLACE;
    // Выключили — больше не пишем, но список читаем. Папка на том же диске, что и библиотека, и не включённая — «не подключено»
    // (так по умолчанию выглядит ./backups из docker-compose), на другом диске — «выключено»
    const off = (await post({ on: false })).data.place;
    const sameDev = fs.statSync(place).dev === fs.statSync(root).dev;
    assert.strictEqual(off.state, sameDev ? 'not-mounted' : 'off');
    const k = files().length;
    await call('POST', '/api/backup/copies');
    assert.strictEqual(files().length, k);
    assert.ok((await call('GET', '/api/backup/copies')).data.copies.every((c) => c.second || c.here));
});
test('копии: проверка — целая копия «ok», обрезанная — нет; прошла — отметка «проверена»; Telegram берёт тот же файл', { skip: !hasSevenZip() && 'нет 7zz' }, async (t) => {
    await resetBackups();
    await setBackupPassword('');
    t.after(resetBackups);
    const notes = [];
    bkp.deps.notify = async (kind, info) => { notes.push([kind, info.why]); };
    t.after(() => { bkp.deps.notify = async () => {}; });
    // Отпечаток изменений запоминается при сборке копии (в server.js — telegramService.changeMark)
    let currentMark = 'm1';
    bkp.deps.mark = async () => currentMark;
    const made = (await call('POST', '/api/backup/copies')).data.made;
    const ok = await call('POST', '/api/backup/check');
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.data));
    assert.deepStrictEqual([ok.data.check.ok, ok.data.check.name, ok.data.check.why], [true, made.name, '']);
    assert.ok(ok.data.check.games >= 1 && ok.data.check.live >= 1);
    assert.strictEqual(ok.data.copies[0].verified, true);
    assert.deepStrictEqual(notes, []);

    // Тот же файл уходит в Telegram: копия свежая, собрана без пароля — как и просит Telegram без пароля
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-tg-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    // «Отправить сейчас» и пароль, которого у копии нет, — своя сборка во временную папку (у каждой своя: library.db не перезаписывается)
    const own = (name) => fs.mkdirSync(path.join(tmp, name), { recursive: true }) || path.join(tmp, name);
    const same = await bkp.forTelegram(tmp, { password: '', mark: 'm1' });
    assert.strictEqual(same.file, path.join(root, '_backups', made.name));
    assert.deepStrictEqual(fs.readdirSync(tmp), [], 'ничего лишнего не собирали');
    // После копии что-то изменилось (отпечаток другой) — старый файл не отдаём: Telegram запишет «отправлено по нынешнее», а в файле этого нет
    currentMark = 'm2';
    assert.ok((await bkp.forTelegram(own('c'), { password: '', mark: 'm2' })).file.startsWith(tmp), 'отпечаток разошёлся — своя сборка');
    assert.ok((await bkp.forTelegram(own('d'), { password: '' })).file.startsWith(tmp), 'без отпечатка готовый файл не берём');
    assert.ok((await bkp.forTelegram(own('a'), { password: '', fresh: true })).file.startsWith(tmp));
    assert.ok((await bkp.forTelegram(own('b'), { password: 'long-enough-pass' })).file.startsWith(tmp));

    // Обрезали файл — новейшая копия не открывается; в Telegram — одно сообщение
    const file = path.join(root, '_backups', made.name);
    fs.writeFileSync(file, fs.readFileSync(file).subarray(0, 300));
    const bad = await call('POST', '/api/backup/check');
    assert.deepStrictEqual([bad.data.check.ok, bad.data.check.why], [false, 'archive']);
    assert.deepStrictEqual(notes, [['check_failed', 'archive']]);
    assert.strictEqual((await call('GET', '/api/backup/copies')).data.check.ok, false);
});
test('копии: Telegram не берёт копию под старым паролем', { skip: !hasSevenZip() && 'нет 7zz' }, async (t) => {
    await resetBackups();
    t.after(async () => { await setBackupPassword(''); await resetBackups(); });
    bkp.deps.mark = async () => 'same';
    assert.strictEqual(await setBackupPassword('password-of-the-A'), 200);
    const made = (await call('POST', '/api/backup/copies')).data.made;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-tg-pw-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    assert.strictEqual((await bkp.forTelegram(tmp, { password: 'password-of-the-A', mark: 'same' })).file, path.join(root, '_backups', made.name));
    // Пароль сменили после копии: файл тем же останется «запертым», но нынешним паролем не открывается — собираем заново
    assert.strictEqual(await setBackupPassword('password-of-the-B'), 200);
    const fresh = path.join(tmp, 'own');
    fs.mkdirSync(fresh);
    assert.ok((await bkp.forTelegram(fresh, { password: 'password-of-the-B', mark: 'same' })).file.startsWith(tmp));
});
// ---- все игры: «Кто есть кто» в игре — /hints/…/people?quiet=1, указатель more
test('все игры, сервер игры: /people?quiet=1 — заранний запрос игры только отвечает: перевод мест в очередь не ставит и язык не отмечает; без quiet — как раньше; указатель more — игре', async (t) => {
    const { send, keys } = await savesSetup(t);
    const people = require('./src/services/people.js');
    const asked = [];
    const more = [{ id: 's0123456789', src: 'Henrietta', name: 'Henrietta', msgs: 12, met: false, cells: ['Actor2#3'] }];
    t.mock.method(people, 'view', async (id, person, lang, opts) => { asked.push([lang, opts.queue, opts.seen, opts.game]); return { people: [], more }; });
    const got = async (q) => { const r = await send('GET', `/hints/${keys.vera}/${SAVE_GAME}/people${q}`); return [r.status, JSON.parse(r.body)]; };
    const [st, body] = await got('?lang=ru&quiet=1');
    assert.deepStrictEqual([st, body.more], [200, more]);
    for (const q of ['?lang=ru', '?lang=ru&quiet=0', '?quiet=1']) assert.strictEqual((await got(q))[0], 200, q);
    assert.deepStrictEqual(asked, [['ru', false, false, true], ['ru', true, true, true], ['ru', true, true, true], ['en', false, false, true]], 'quiet=1 — queue и seen выключены; язык остаётся: имена из кэша бесплатны');
    assert.strictEqual((await send('GET', `/hints/${'0'.repeat(48)}/${SAVE_GAME}/people?quiet=1`)).status, 403, 'чужой ключ — как всегда');
});
test('поиск по репликам: «Без спойлеров» — замки и найденное доходят до индекса, закрытые игры считаются по запрошенной игре', async () => {
  const lines = require('./src/services/sceneLines.js');
  const sceneSpoil = require('./src/services/sceneSpoil.js');
  let seen = null;
  const oldShut = sceneSpoil.shutOf;
  try {
    sceneSpoil.shutOf = async (ids, opts) => ({ locked: new Set(opts.noSpoil ? [GAME] : []), found: new Set([`${GAME}|m1e1`]), ids, opts });
    lines.search = async (q, opts) => { seen = opts; return { total: 0, games: [], indexed: 0, library: 0, building: null, scenes: [] }; };
    await call('GET', '/api/lines/search?q=husband&nospoil=1');
    assert.deepStrictEqual([seen.shut.locked, seen.shut.found], [[GAME], [`${GAME}|m1e1`]]);
    await call('GET', '/api/lines/search?q=husband');
    assert.strictEqual(seen.shut, null, 'ничего не закрыто — индексу не передаётся');
  } finally {
    sceneSpoil.shutOf = oldShut;
    delete lines.search;
  }
});
// --- Журнал вкуса и лента «По вкусу» (маршруты, services/taste.js) ---
async function tasteHttpSetup(t) {
    const vera = await personalSetup(t);
    const db = dbService.get();
    const www = path.join(root, GAME, 'www');
    fs.mkdirSync(path.join(www, 'img', 'pictures'), { recursive: true });
    fs.writeFileSync(path.join(www, 'img', 'pictures', 'mine.png'), PNG);
    const gallery = require('./src/services/gallery.js');
    await gallery.forget(GAME);
    await gallery.build(GAME).promise;
    t.after(async () => { await db.run('DELETE FROM taste_log'); await db.run('DELETE FROM taste_prefs'); });
    await db.run('DELETE FROM taste_log');
    await db.run('DELETE FROM taste_prefs');
    return { vera, db, FILE: 'img/pictures/mine.png' };
}
test('вкус: без строгого отбора кадров журнал не пишется — ни сердечко, ни просмотр', async (t) => {
    const { db, FILE } = await tasteHttpSetup(t);
    t.after(() => db.run('DELETE FROM gallery_favorites'));
    assert.strictEqual((await call('PUT', '/api/favorites', { json: { game: GAME, file: FILE, kind: 'cg' } })).status, 200);
    assert.deepStrictEqual((await call('POST', '/api/taste/mark', { json: { game: GAME, file: FILE, kind: 'look' } })).data, { ok: false, why: 'off' });
    assert.deepStrictEqual(await db.all('SELECT kind FROM taste_log'), []);
});
test('лента по вкусу: разбор выключен — обычная лента с off, без блока taste', async (t) => {
    await tasteHttpSetup(t);
    const out = (await call('GET', '/api/pictures/feed?taste=1')).data;
    assert.deepStrictEqual([out.off, out.taste, Array.isArray(out.games)], [true, undefined, true]);
});
// ---- «Как кино» и «Дальше похожие»: маршруты ----
test('кино: /api/gallery/:id/film — годные кадры с рамками и drift; разбор выключен — drift: false; закрытая игра — 404', async (t) => {
    const fx = await accessSetup(t);
    const lena = await fx.person('Lena', [OPEN]);
    const strictFrames = require('./src/services/strictFrames.js');
    const seen = [];
    t.mock.method(strictFrames, 'film', async (id) => { seen.push(id); return { 'img/pictures/open.png': [10, 20, 30, 40], 'img/pictures/b.png': [] }; });
    const mine = await call('GET', `/api/gallery/${OPEN}/film`);
    assert.deepStrictEqual([mine.status, mine.data], [200, { frames: { 'img/pictures/open.png': [10, 20, 30, 40], 'img/pictures/b.png': [] }, drift: false }]);
    assert.strictEqual((await call('GET', `/api/gallery/${OPEN}/film`, lena.as)).status, 200, 'открытая человеку игра — можно');
    assert.strictEqual((await call('GET', `/api/gallery/${HID}/film`, lena.as)).status, 404, 'закрытая — как будто её нет');
    assert.strictEqual((await call('GET', '/api/gallery/..%2Fx/film')).status, 400);
    assert.strictEqual((await call('GET', `/api/gallery/${OPEN}/film`, { auth: false })).status, 401);
    assert.deepStrictEqual(seen.filter((id) => id === HID), [], 'до закрытой игры маршрут не доходит');
});
test('дальше похожие: POST /api/pictures/drift — следующий с названием игры, сценой и рамкой; кривое тело и seen больше 300 — 400; кадр без вектора при выключенном разборе — 503 off; закрытая игра — 404', async (t) => {
    const fx = await accessSetup(t);
    const lena = await fx.person('Lena', [OPEN]);
    const strictFrames = require('./src/services/strictFrames.js');
    const drift = require('./src/services/drift.js');
    // Лимит шага «не чаще раза в секунду» здесь не проверяем (он в tests/server.scenes.test.js): запросы идут подряд
    const gapWas = drift.gap; drift.gap = 0; t.after(() => { drift.gap = gapWas; });
    const gallery = require('./src/services/gallery.js');
    const libraryScenes = require('./src/services/libraryScenes.js');
    const F = 'img/pictures/open.png';
    const post = (json, who = {}) => call('POST', '/api/pictures/drift', { ...who, json });
    // Кривое тело
    for (const bad of [{}, { game: OPEN }, { game: '..', f: F, seen: [] }, { game: OPEN, f: F }, { game: OPEN, f: F, seen: 'x' }, { game: OPEN, f: F, seen: [[OPEN]] },
        { game: OPEN, f: F, seen: [['..', 'a']] }, { game: OPEN, f: 'x'.repeat(1001), seen: [] }, { game: OPEN, f: F, seen: Array.from({ length: 301 }, () => [OPEN, 'a.png']) }]) {
        assert.strictEqual((await post(bad)).status, 400, JSON.stringify(bad).slice(0, 80));
    }
    // Вектора нет: разбор выключен — 503 с off, а кадра нет в оглавлении — 404
    assert.deepStrictEqual((await post({ game: OPEN, f: F, seen: [] })).data, { error: 'unavailable', off: true });
    assert.strictEqual((await post({ game: OPEN, f: 'нет.png', seen: [] })).status, 404);
    // Закрытая человеку игра — 404 до маршрута
    assert.strictEqual((await post({ game: HID, f: F, seen: [] }, lena.as)).status, 404);
    // Есть вектор: ответ собран из следующего кадра, строки игры, сцены и рамки
    t.mock.method(gallery, 'frameVector', async () => new Float32Array(4));
    const calls = [];
    t.mock.method(drift, 'next', async (vec, ids, opts) => { calls.push([ids, opts.from, opts.seen]); return { game: OPEN, file: F, key: 'album', score: 0.8 }; });
    t.mock.method(strictFrames, 'of', async () => new Map([[F, { a: 'album', face: Int16Array.from([1, 2, 3, 4]) }]]));
    t.mock.method(libraryScenes, 'sceneOf', async () => ({ key: 'scenes/x', n: 0, title: 'Сцена' }));
    const ok = await post({ game: OPEN, f: F, seen: [[OPEN, 'a.png']] }, lena.as);
    assert.deepStrictEqual(ok.data.next, { game: OPEN, file: F, key: 'album', title: 'Open Title', scene: { key: 'scenes/x', n: 0, title: 'Сцена' }, film: [1, 2, 3, 4] });
    assert.deepStrictEqual(calls[0][0], [OPEN], 'кандидаты — только игры, открытые человеку');
    assert.deepStrictEqual([calls[0][1], calls[0][2]], [{ game: OPEN, file: F }, [[OPEN, 'a.png']]]);
    // Повторный t.mock.method на уже подменённом методе не снимается в конце теста и портит следующие: меняем ответ у той же подмены
    drift.next.mock.mockImplementation(async () => null);
    assert.deepStrictEqual((await post({ game: OPEN, f: F, seen: [] })).data, { next: null });
});
test('избранное: ?film=1 — у кадра сцена и рамка; кадр не по отбору — без рамки; без film=1 и с ?game= — ответ прежний', async (t) => {
    const fx = await accessSetup(t);
    const www = path.join(root, OPEN, 'www', 'img', 'pictures');
    fs.writeFileSync(path.join(www, 'plain.png'), PNG);
    const gallery = require('./src/services/gallery.js');
    await gallery.forget(OPEN);
    await gallery.build(OPEN).promise;
    const strictFrames = require('./src/services/strictFrames.js');
    const libraryScenes = require('./src/services/libraryScenes.js');
    const GOOD = 'img/pictures/open.png';
    const PLAIN = 'img/pictures/plain.png';
    const db = dbService.get();
    t.after(() => db.run('DELETE FROM gallery_favorites'));
    for (const file of [GOOD, PLAIN]) assert.strictEqual((await call('PUT', '/api/favorites', { json: { game: OPEN, file, kind: 'cg' } })).status, 200);
    t.mock.method(strictFrames, 'of', async () => new Map([[GOOD, { a: 'album', face: Int16Array.from([5, 6, 7, 8]) }]]));
    t.mock.method(libraryScenes, 'sceneOf', async (g, f) => (f === GOOD ? { key: 'k', n: 1, title: 'T' } : null));
    const rows = (await call('GET', '/api/favorites?film=1')).data;
    const by = (f) => rows.find((r) => r.file === f);
    assert.deepStrictEqual([by(GOOD).film, by(GOOD).scene], [[5, 6, 7, 8], { key: 'k', n: 1, title: 'T' }]);
    assert.ok(!('film' in by(PLAIN)) && !('scene' in by(PLAIN)), 'кадр не из отбора — без рамки и сцены');
    for (const url of ['/api/favorites', `/api/favorites?game=${OPEN}`]) {
        assert.ok((await call('GET', url)).data.every((r) => !('film' in r) && !('scene' in r)), `${url}: ответ прежний`);
    }
    assert.ok(fx);
});
test('избранное: ?film=1 у человека — кадры игр вне его списка не отдаются, до строгого отбора они не доходят', async (t) => {
    const fx = await accessSetup(t);
    const lena = await fx.person('Lena', [OPEN]);
    const strictFrames = require('./src/services/strictFrames.js');
    const libraryScenes = require('./src/services/libraryScenes.js');
    const asked = [];
    await fx.db.run("INSERT INTO user_gallery_favorites (user_id, game_id, file, kind, at) VALUES (?, ?, 'img/pictures/zqxsecret.png', 'cg', 2)", [lena.id, HID]);
    await fx.db.run("INSERT INTO user_gallery_favorites (user_id, game_id, file, kind, at) VALUES (?, ?, 'img/pictures/open.png', 'cg', 1)", [lena.id, OPEN]);
    t.mock.method(strictFrames, 'of', async (id) => { asked.push(id); return new Map([['img/pictures/open.png', { a: 'a', face: null }], ['img/pictures/zqxsecret.png', { a: 'z', face: Int16Array.from([1, 2, 3, 4]) }]]); });
    t.mock.method(libraryScenes, 'sceneOf', async (g) => ({ key: `k-${g}`, n: 0, title: g }));
    const rows = (await call('GET', '/api/favorites?film=1', lena.as)).data;
    assert.deepStrictEqual(rows.map((r) => r.game), [OPEN], 'закрытая игра — как будто её нет');
    assert.ok(!asked.includes(HID), 'строгий отбор закрытой игры не спрашивали');
    assert.ok(!JSON.stringify(rows).includes('zqx'), 'ни кадра, ни сцены, ни рамки закрытой игры');
});
test('дальше похожие: у человека кандидаты — только открытые ему игры, кадр закрытой игры не возвращается (настоящий drift на подставных играх)', async (t) => {
    const fx = await accessSetup(t);
    const lena = await fx.person('Lena', [OPEN]);
    const strictFrames = require('./src/services/strictFrames.js');
    const drift = require('./src/services/drift.js');
    const gapWas = drift.gap; drift.gap = 0; t.after(() => { drift.gap = gapWas; });
    const gallery = require('./src/services/gallery.js');
    const { EMBED_SIZE } = gallery;
    const F = 'img/pictures/open.png';
    const rowsOf = { [OPEN]: ['open.png', 'open2.png'], [HID]: ['zqxbest.png'] };
    const mat = (n, m) => { const a = new Int8Array(n * EMBED_SIZE); for (let r = 0; r < n; r++) a[r * EMBED_SIZE] = m; return a; };
    t.mock.method(gallery, 'frameVector', async () => { const v = new Float32Array(EMBED_SIZE); v[0] = 200 / 127; return v; });
    const asked = [];
    t.mock.method(gallery, 'searchData', async (id) => (rowsOf[id] ? { names: rowsOf[id].map((f) => `img/pictures/${f}`), mat: mat(rowsOf[id].length, id === HID ? 120 : 100), byTag: new Map() } : null));
    t.mock.method(strictFrames, 'of', async (id) => { asked.push(id); return new Map((rowsOf[id] || []).map((f) => [`img/pictures/${f}`, { a: `${id}/${f}`, face: null }])); });
    const post = (who) => call('POST', '/api/pictures/drift', { ...who, json: { game: OPEN, f: F, seen: [] } });
    const mine = await post(lena.as);
    assert.deepStrictEqual([mine.status, mine.data.next?.game, mine.data.next?.file], [200, OPEN, 'img/pictures/open2.png']);
    assert.ok(!asked.includes(HID), 'закрытую игру не обходили вовсе');
    assert.ok(!JSON.stringify(mine.data).includes('zqx'));
});
// ---- «Для других» (services/others.js, routes/account.js, routes/users.js) ----
const othersSvc = require('./src/services/others.js');
const dropOthers = async () => {
    for (const table of ['person_public', 'person_hidden_games', 'person_blocks']) await dbService.get().run(`DELETE FROM ${table}`);
    await dropUsers();
    await othersSvc.reload();
    othersSvc.forgetWrites();
};
// Люди с известным порядком создания: «#2», «#3»… не зависят от миллисекунд
async function numbered(...names) {
    const ids = [];
    for (const [i, name] of names.entries()) {
        const id = await addUser(name, `${name.toLowerCase()}-pass-1`);
        await dbService.get().run('UPDATE users SET created_at = ? WHERE id = ?', [1000 + i, id]);
        ids.push(id);
    }
    return ids;
}
test('для других: маршруты — имя, «меня видно», прогресс, скрытая игра, блокировки; /me совпадает; владелец тем же путём; закрытая игра — 404; пароль не выбран — 403; не больше 30 записей в минуту', async (t) => {
    t.after(dropOthers);
    const CLOSED = 'Closed_For_Others';
    await dbService.get().run("INSERT INTO games (id, title, addedAt, ready) VALUES (?, 'Closed One', 1, 1)", [CLOSED]);
    t.after(() => dbService.get().run('DELETE FROM games WHERE id = ?', [CLOSED]));
    const [annaId, borisId, veraId] = await numbered('Anna', 'Boris', 'Vera');
    await call('PUT', `/api/users/${annaId}/games`, { json: { limited: true, games: [GAME] } });
    const anna = await asPerson('Anna', 'anna-pass-1');
    const boris = await asPerson('Boris', 'boris-pass-1');
    const vera = await asPerson('Vera', 'vera-pass-1');
    const as = (cookieValue, method, url, json) => call(method, url, { ...withCookie(cookieValue), json });
    const put = (cookieValue, json) => as(cookieValue, 'PUT', '/api/account/others', json);

    const first = await as(anna, 'GET', '/api/account/others');
    assert.strictEqual(first.status, 200);
    assert.deepStrictEqual(first.data, { name: '', fallback: '#2', share: '', visible: true, showGame: false, hidden: [], blocked: [], people: [{ id: 'owner', name: '#1' }, { id: borisId, name: '#3' }, { id: veraId, name: '#4' }] });

    // Имя: пробелы по краям уходят, /me показывает то же; занятое без учёта регистра — 409; кривое — 400; не строка — 400 «bad»
    const named = await put(anna, { name: '  Аня ' });
    assert.deepStrictEqual([named.status, named.data.others.name, named.data.others.fallback], [200, 'Аня', '#2']);
    assert.deepStrictEqual((await as(anna, 'GET', '/api/me')).data.others, named.data.others);
    const taken = await put(boris, { name: 'аня' });
    assert.deepStrictEqual([taken.status, taken.data.reason], [409, 'shown-taken']);
    assert.deepStrictEqual((await put(boris, { name: '#7' })).data.reason, 'shown-bad');
    assert.deepStrictEqual((await put(boris, { name: 7 })).data.reason, 'bad');
    assert.strictEqual((await put(boris, { visible: 'да' })).status, 400);
    assert.strictEqual((await put(boris, { name: 'Anna' })).status, 200, 'логин другого человека имя для других не занимает');
    assert.strictEqual((await put(boris, { name: '' })).data.others.name, '');

    // Владелец — тем же путём; в списке людей виден и логин, и имя для других
    const mine = await call('PUT', '/api/account/others', { json: { name: 'Хозяин', share: true } });
    assert.deepStrictEqual(mine.data.others, { name: 'Хозяин', fallback: '#1', share: 'on', visible: true, showGame: false, hidden: [] });
    assert.deepStrictEqual((await call('GET', '/api/me')).data.others, mine.data.others);
    const list = (await call('GET', '/api/users')).data;
    assert.deepStrictEqual(list.map((u) => [u.name, u.shown, u.fallback]), [[USER, 'Хозяин', '#1'], ['Anna', 'Аня', '#2'], ['Boris', '', '#3'], ['Vera', '', '#4']]);

    // «Меня видно» и прогресс
    const off = await put(anna, { visible: false, share: true });
    assert.deepStrictEqual([off.data.others.visible, off.data.others.share], [false, 'on']);
    assert.strictEqual((await put(anna, { share: false })).data.others.share, 'off');
    await put(anna, { visible: true });

    // Скрытая игра: названия — только открытых; закрытая и несуществующая отвечают одинаково; неверное тело — 400
    const hid = await as(anna, 'PUT', `/api/account/others/games/${GAME}`, { hidden: true });
    assert.deepStrictEqual([hid.status, hid.data.others.hidden], [200, [GAME]]);
    const view = (await as(anna, 'GET', '/api/account/others')).data;
    assert.deepStrictEqual(view.hidden.map((g) => g.id), [GAME]);
    assert.match(view.hidden[0].title, /Test Game/);
    const closed = await as(anna, 'PUT', `/api/account/others/games/${CLOSED}`, { hidden: true });
    const missing = await as(anna, 'PUT', '/api/account/others/games/No_Such_Game', { hidden: true });
    assert.deepStrictEqual([closed.status, closed.data, missing.status], [404, { error: 'Игра не найдена' }, 404]);
    assert.strictEqual((await as(boris, 'PUT', '/api/account/others/games/No_Such_Game', { hidden: true })).status, 404);
    assert.strictEqual((await as(anna, 'PUT', `/api/account/others/games/${GAME}`, { hidden: 'да' })).status, 400);
    assert.deepStrictEqual((await as(anna, 'PUT', `/api/account/others/games/${GAME}`, { hidden: false })).data.others.hidden, []);
    assert.deepStrictEqual((await as(anna, 'GET', '/api/account/others')).data.hidden, []);
    // Закрыли игру человеку — скрытая строка остаётся, но списка она не светит
    await as(anna, 'PUT', `/api/account/others/games/${GAME}`, { hidden: true });
    await call('PUT', `/api/users/${annaId}/games`, { json: { limited: true, games: [] } });
    assert.deepStrictEqual((await as(anna, 'GET', '/api/account/others')).data.hidden, []);
    await call('PUT', `/api/users/${annaId}/games`, { json: { limited: true, games: [GAME] } });
    await as(anna, 'PUT', `/api/account/others/games/${GAME}`, { hidden: false });

    // Блокировки: только тем, с кем есть общая игра; себя и неизвестного нельзя; второй человек событий не получает
    const cache = require('./src/utils/cache.js');
    const heard = [];
    const realIo = cache.getIo();
    cache.setIo({ to: (room) => ({ emit: (event) => heard.push([room, event]) }), emit: (event) => heard.push(['all', event]) });
    try {
        const blocked = await as(anna, 'PUT', `/api/account/blocks/${borisId}`);
        assert.deepStrictEqual([blocked.status, blocked.data], [200, { blocked: [{ id: borisId, name: '#3' }] }]);
        assert.deepStrictEqual(heard, [[`user:${annaId}`, 'account-changed']], 'только тому, кто заблокировал');
        heard.length = 0;
        assert.deepStrictEqual((await as(anna, 'DELETE', `/api/account/blocks/${borisId}`)).data, { blocked: [] });
        assert.deepStrictEqual(heard, [[`user:${annaId}`, 'account-changed']]);
    } finally {
        cache.setIo(realIo);
    }
    await as(anna, 'PUT', `/api/account/blocks/${borisId}`);
    const after = (await as(anna, 'GET', '/api/account/others')).data;
    assert.deepStrictEqual([after.blocked, after.people.map((p) => p.id).sort()], [[{ id: borisId, name: '#3' }], [veraId, 'owner'].sort()]);
    assert.deepStrictEqual((await as(boris, 'GET', '/api/account/others')).data.people.map((p) => p.id).sort(), ['owner', annaId, veraId].sort(), 'заблокировавший Борю остаётся в его списке: список блокировку не выдаёт');
    for (const id of [annaId, 'nobody', veraId + 'x']) assert.strictEqual((await as(anna, 'PUT', `/api/account/blocks/${id}`)).status, 404, id);
    assert.strictEqual((await as(anna, 'DELETE', '/api/account/blocks/nobody')).status, 404);
    assert.strictEqual((await as(boris, 'DELETE', `/api/account/blocks/${annaId}`)).status, 404, 'чужую блокировку снять нельзя');
    assert.deepStrictEqual((await as(anna, 'DELETE', `/api/account/blocks/${borisId}`)).data, { blocked: [] });
    assert.strictEqual((await as(anna, 'DELETE', `/api/account/blocks/${borisId}`)).status, 404);

    // Не больше 30 записей в минуту; у другого человека счёт свой
    othersSvc.forgetWrites();
    for (let i = 0; i < othersSvc.MAX_WRITES; i++) assert.strictEqual((await put(vera, { visible: i % 2 === 0 })).status, 200);
    const slow = await put(vera, { visible: true });
    assert.deepStrictEqual([slow.status, slow.data.reason], [429, 'slow']);
    assert.strictEqual((await put(boris, { visible: true })).status, 200);

    // Пароль не выбран — доступа нет
    await addUser('Nina', 'nina-pass-1', { mustChange: 1 });
    const nina = await asPerson('Nina', 'nina-pass-1');
    const must = await as(nina, 'GET', '/api/account/others');
    assert.deepStrictEqual([must.status, must.data.reason], [403, 'must-change']);
    assert.strictEqual((await put(nina, { visible: false })).data.reason, 'must-change');
    assert.strictEqual((await call('PUT', '/api/account/others', { auth: false, json: {} })).status, 401);
});
test('люди: имя для других при добавлении — занятое и кривое не заводят человека, без имени работает как раньше; в списке логин и имя; адреса для записки — только владельцу', async (t) => {
    t.after(dropOthers);
    const post = (json, extra = {}) => call('POST', '/api/users', { json: { password: 'temp-pass', ...json }, ...extra });
    const count = async () => (await dbService.get().get('SELECT COUNT(*) AS n FROM users')).n;
    const anna = await post({ name: 'Anna', shown: 'Аня' });
    assert.deepStrictEqual([anna.status, anna.data.name, anna.data.mustChange, anna.data.shown, anna.data.fallback], [200, 'Anna', true, 'Аня', '#2']);
    assert.deepStrictEqual([await count()], [1]);
    const taken = await post({ name: 'Boris', shown: 'аня' });
    assert.deepStrictEqual([taken.status, taken.data.reason, await count()], [409, 'shown-taken', 1]);
    for (const shown of ['#4', 7, 'x'.repeat(25), 'а​б']) {
        const bad = await post({ name: 'Boris', shown });
        assert.deepStrictEqual([bad.status, bad.data.reason, await count()], [400, 'shown-bad', 1], JSON.stringify(shown));
    }
    const cora = await post({ name: 'Cora' });
    assert.deepStrictEqual([cora.status, cora.data.shown, cora.data.fallback], [200, '', '#3'], 'старые клиенты и сценарии имя не шлют');
    const list = (await call('GET', '/api/users')).data;
    assert.deepStrictEqual(list.map((u) => [u.name, u.shown, u.fallback]), [[USER, '', '#1'], ['Anna', 'Аня', '#2'], ['Cora', '', '#3']], 'name — по-прежнему логин');
    // Человеку этих мест не видно
    await dbService.get().run('UPDATE users SET must_change = 0');
    const herCookie = await asPerson('Anna', 'temp-pass');
    for (const [method, url] of [['GET', '/api/users'], ['GET', '/api/users/addresses'], ['POST', '/api/users']]) {
        const res = await call(method, url, { ...withCookie(herCookie), json: method === 'POST' ? { name: 'X', password: 'temp-pass', shown: 'Y' } : undefined });
        assert.deepStrictEqual([res.status, res.data.reason], [403, 'owner-only'], `${method} ${url}`);
    }
    // Адреса для «Записки для входа»: список владельца из окна Telegram, уже очищенный; без списка — пусто
    const telegram = require('./src/services/telegram.js');
    t.after(() => telegram.savePrefs({ library: '' }));
    assert.deepStrictEqual((await call('GET', '/api/users/addresses')).data, { addresses: [] });
    await telegram.savePrefs({ library: 'http://192.168.1.40 https://lib.example.com// ftp://x' });
    assert.deepStrictEqual((await call('GET', '/api/users/addresses')).data, { addresses: ['http://192.168.1.40/', 'https://lib.example.com/'] });
    access.flags.accountsOn = false;
    assert.strictEqual((await call('GET', '/api/users/addresses')).status, 404, 'пока учётные записи выключены, маршрутов как будто нет');
});
test('для других: восстановление — три таблицы возвращаются, кэш перечитан сразу; повтор имени в копии не откатывает восстановление; блокировка с неизвестным человеком и чужие строки пропущены', async (t) => {
    t.after(dropOthers);
    const db = dbService.get();
    const { restoreBackup } = require('./src/routes/backup.js');
    const { trash } = require('./src/routes/games.js');
    const [annaId] = await numbered('Anna');
    await othersSvc.setOwn('owner', { name: 'Босс' });
    await othersSvc.setHidden('owner', GAME, true);
    await othersSvc.setOwn(annaId, { name: 'Аня' });
    await othersSvc.block(annaId, 'owner');
    // Через настоящий маршрут (нужен 7zz для архива): после копии стёрли строки напрямую и перечитали кэш — он говорит «видно, без имени,
    // без блокировки»; после восстановления кэш обязан знать вернувшееся сразу, без перезапуска
    if (hasSevenZip()) {
        const backup = await call('GET', '/api/backup');
        assert.strictEqual(backup.status, 200);
        for (const table of ['person_public', 'person_hidden_games', 'person_blocks']) await db.run(`DELETE FROM ${table}`);
        await othersSvc.reload();
        assert.deepStrictEqual([await othersSvc.displayName('owner'), othersSvc.liveIn('owner', GAME), othersSvc.blocked('owner', annaId)], ['#1', true, false]);
        const res = await upload('/api/backup/restore', 'backup', 'copy.zip', backup.raw);
        assert.strictEqual(res.status, 200, JSON.stringify(res.data));
        assert.deepStrictEqual([await othersSvc.displayName('owner'), othersSvc.liveIn('owner', GAME), othersSvc.blocked('owner', annaId), await othersSvc.displayName(annaId)], ['Босс', false, true, 'Аня'], 'кэш уже знает, перезапуск не нужен');
    }

    // Копия с повтором имени у разных людей, строками чужих и блокировкой с неизвестным человеком
    const [a, b] = ['a', 'b'].map((ch) => `u${ch.repeat(16)}`);
    const ghost = `u${'f'.repeat(16)}`;
    const dir = fs.mkdtempSync(path.join(root, '_tmp_othersbk'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const bk = await openDb(path.join(dir, 'library.db'));
    await bk.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE wishlist (key TEXT PRIMARY KEY);
        CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, pass_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT '');
        CREATE TABLE person_public (user_id TEXT PRIMARY KEY, shown TEXT NOT NULL DEFAULT '', visible INTEGER NOT NULL DEFAULT 1, share TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE person_hidden_games (user_id TEXT NOT NULL, game_id TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, game_id));
        CREATE TABLE person_blocks (user_id TEXT NOT NULL, other_id TEXT NOT NULL, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, other_id))`);
    await bk.run("INSERT INTO users VALUES (?, 'Anna', 'h', 0, 1000, ''), (?, 'Новая', 'h', 0, 2000, ''), (?, 'Ещё', 'h', 0, 3000, '')", [annaId, a, b]);
    await bk.run("INSERT INTO person_public VALUES (?, 'Аня', 0, 'on', 9999999999999), (?, 'Аня', 1, 'off', 5), (?, 'Аня', 1, '', 5), (?, 'Призрак', 1, '', 5), ('owner', 'Босс', 1, '', 1)", [a, b, annaId, ghost]);
    await bk.run("INSERT INTO person_hidden_games VALUES (?, ?, 5), (?, ?, 5), ('owner', 'Other_Game', 5)", [a, GAME, ghost, GAME]);
    await bk.run("INSERT INTO person_blocks VALUES (?, 'owner', 5), (?, ?, 5), ('owner', ?, 5), (?, ?, 5)", [a, a, ghost, b, ghost, b]);
    await bk.close();
    await restoreBackup(dir, { trash, store: {}, onSave: async () => {} });
    await othersSvc.reload();
    const ids = async (sql) => (await db.all(sql)).map((r) => r.user_id).sort();
    assert.deepStrictEqual(await ids('SELECT user_id FROM person_public'), ['owner', annaId, a, b].sort(), 'три человека с именем «Аня» не откатили восстановление; строка человека, которого нет, пропущена');
    assert.strictEqual((await db.all("SELECT 1 FROM person_public WHERE shown = 'Аня'")).length, 3, 'повтор имени разрешён: уникальность держит только запись через сервис');
    assert.deepStrictEqual([othersSvc.liveIn(a, GAME), othersSvc.liveIn(b, GAME), othersSvc.shareState(a)], [false, true, 'on']);
    assert.deepStrictEqual([othersSvc.hiddenGame(a, GAME), othersSvc.hiddenGame('owner', 'Other_Game'), othersSvc.hiddenGame(ghost, GAME)], [true, true, false], 'строка чужого человека не вернулась');
    assert.deepStrictEqual(await ids('SELECT user_id FROM person_hidden_games'), ['owner', 'owner', a].sort());
    assert.deepStrictEqual((await db.all('SELECT user_id, other_id FROM person_blocks')).map((r) => `${r.user_id}>${r.other_id}`).sort(), [`${annaId}>owner`, `${a}>owner`, `owner>${b}`].sort(), 'блокировки с неизвестным человеком не вернулись');
});
// ---- Записки на карте, советы и картинки друзьям (services/mapNotes.js, services/friendMail.js, routes/friendMail.js, routes/play.js) ----
const mapNotesSvc = require('./src/services/mapNotes.js');
const friendMailSvc = require('./src/services/friendMail.js');
// Двое людей и сервер игр с теми же службами, что собирает server.js (savesSetup). Таблицы «для других» и писем — с нуля
async function mailSetup(t) {
    const s = await savesSetup(t);
    const wipe = async () => {
        for (const table of ['map_notes', 'friendmail_recs', 'friendmail_pics', 'person_public', 'person_hidden_games', 'person_blocks']) await dbService.get().run(`DELETE FROM ${table}`);
        await othersSvc.reload();
        othersSvc.forgetWrites();
        friendMailSvc.forgetBursts();
    };
    await wipe();
    t.after(wipe);
    const jsonOf = (r) => { try { return JSON.parse(r.body || '{}'); } catch { return {}; } };
    return { ...s, jsonOf, api: (who, method, url, json) => call(method, url, { ...s.as[who], json }) };
}
const MAIL_FP = '7:2:20x15x1';
test('записки на карте: шаблон и слово, подпись только по желанию, «помогло» числом, убирает автор; видимость, блокировка, «Без спойлеров» и пределы', async (t) => {
    const { send, keys, veraId, borisId, jsonOf, api, gameKey, revOf, db } = await mailSetup(t);
    const base = (who) => `/notes/${keys[who]}/${SAVE_GAME}`;
    const post = (who, body) => send('POST', base(who), body);
    const list = async (who, q = '') => jsonOf(await send('GET', `${base(who)}?fp=${encodeURIComponent(MAIL_FP)}${q}`)).notes;

    // Страница игры получает адрес записок
    const fileKey = gameKey(dbService.getSessionToken(), SAVE_GAME, await revOf(SAVE_GAME));
    const page = await send('GET', `/g/${fileKey}/${SAVE_GAME}/www/index.html?s=${keys.vera}`);
    assert.strictEqual(JSON.parse(/window\.__RPG=(\{.*?\})<\/script>/.exec(page.body)[1]).notes, `/notes/${keys.vera}`);

    // Оставить и прочитать: без подписи — «кто-то» (by пусто); в ответе нет ни id людей, ни времени
    const made = await post('vera', { fp: MAIL_FP, x: 3, y: 4, t: 2, w: 5, named: false });
    assert.strictEqual(made.status, 200);
    const note = jsonOf(made).note;
    assert.match(note.id, /^[\w-]{12}$/);
    assert.deepStrictEqual(note, { id: note.id, x: 3, y: 4, t: 2, w: 5, by: '', n: 0, mine: true, me: false });
    const raw = await send('GET', `${base('boris')}?fp=${encodeURIComponent(MAIL_FP)}`);
    assert.ok(!/u[0-9a-f]{16}|created_at|author|helped/.test(raw.body), raw.body);
    assert.strictEqual(raw.status, 200);
    assert.deepStrictEqual(jsonOf(raw).notes, [{ ...note, mine: false }]);
    assert.deepStrictEqual(await (async () => jsonOf(await send('GET', `${base('boris')}?fp=${encodeURIComponent('7:3:20x15x1')}`)).notes)(), [], 'другая карта — других записок нет');
    assert.deepStrictEqual(await list('vera', '&nospoil=0'), [{ ...note }]);

    // «Помогло»: один раз с человека, на свою нельзя, чужой id — «нет»; наружу только число
    assert.deepStrictEqual(jsonOf(await send('POST', `${base('boris')}/${note.id}/helped`)), { n: 1 });
    const again = await send('POST', `${base('boris')}/${note.id}/helped`);
    assert.deepStrictEqual([again.status, jsonOf(again).error], [409, 'again']);
    const own = await send('POST', `${base('vera')}/${note.id}/helped`);
    assert.deepStrictEqual([own.status, jsonOf(own).error], [409, 'own']);
    assert.strictEqual((await send('POST', `${base('boris')}/AAAAAAAAAAAA/helped`)).status, 404);
    assert.strictEqual((await send('POST', `${base('boris')}/x/helped`)).status, 404);
    assert.deepStrictEqual([(await list('boris'))[0].n, (await list('boris'))[0].me, (await list('vera'))[0].me], [1, true, false]);

    // Вторая записка на той же клетке заменяет первую и сбрасывает «помогло»
    const second = jsonOf(await post('vera', { fp: MAIL_FP, x: 3, y: 4, t: 1, w: 2 })).note;
    assert.notStrictEqual(second.id, note.id);
    assert.deepStrictEqual((await list('boris')).map((n) => [n.t, n.w, n.n, n.me]), [[1, 2, 0, false]]);

    // Подпись: имя для других, а не логин; скрыл игру или себя — записка остаётся, подписи нет
    assert.strictEqual((await api('vera', 'PUT', '/api/account/others', { name: 'Вера' })).status, 200);
    const signed = jsonOf(await post('vera', { fp: MAIL_FP, x: 5, y: 5, t: 6, w: 0, named: true })).note;
    assert.strictEqual(signed.by, 'Вера');
    assert.deepStrictEqual((await list('boris')).filter((n) => n.id === signed.id).map((n) => n.by), ['Вера']);
    assert.strictEqual((await api('vera', 'PUT', `/api/account/others/games/${SAVE_GAME}`, { hidden: true })).status, 200);
    assert.deepStrictEqual((await list('boris')).filter((n) => n.id === signed.id).map((n) => n.by), [''], 'автор скрыл игру — подпись пропала');
    const blockedWrite = await post('vera', { fp: MAIL_FP, x: 6, y: 6, t: 9 });
    assert.deepStrictEqual([blockedWrite.status, jsonOf(blockedWrite).error], [403, 'hidden'], 'скрывшему игру записку не оставить');
    assert.deepStrictEqual(await list('vera'), [], 'и не прочитать');
    assert.deepStrictEqual([(await send('POST', `${base('vera')}/${second.id}/helped`)).status], [404]);
    assert.strictEqual((await api('vera', 'PUT', `/api/account/others/games/${SAVE_GAME}`, { hidden: false })).status, 200);
    assert.strictEqual((await api('vera', 'PUT', '/api/account/others', { visible: false })).status, 200);
    assert.deepStrictEqual([(await post('vera', { fp: MAIL_FP, x: 6, y: 6, t: 9 })).status, (await list('vera')).length], [403, 0], 'не видно людям — записок нет');
    assert.deepStrictEqual((await list('boris')).filter((n) => n.id === signed.id).map((n) => n.by), ['']);
    assert.strictEqual((await api('vera', 'PUT', '/api/account/others', { visible: true })).status, 200);

    // Проверки: номера шаблона и слова, клетка внутри карты, целые числа, отпечаток карты
    const bad = async (body) => (await post('vera', body)).status;
    for (const o of [{ t: 12 }, { t: 0 }, { t: 1, w: 0 }, { t: 1, w: 21 }, { t: 6, w: 3 }, { t: 1, w: 2, x: 20 }, { t: 1, w: 2, y: 15 }, { t: 1, w: 2, x: -1 }, { t: 1, w: 2, x: '3' }, { t: 1, w: 2, fp: 'bad' }, { t: '2', w: 1 }]) {
        assert.strictEqual(await bad({ fp: MAIL_FP, x: 1, y: 1, w: 0, ...o }), 400, JSON.stringify(o));
    }

    // Не больше 3 записок на карте: четвёртая — full-map
    assert.strictEqual((await post('vera', { fp: MAIL_FP, x: 7, y: 7, t: 9 })).status, 200);
    const full = await post('vera', { fp: MAIL_FP, x: 8, y: 8, t: 9 });
    assert.deepStrictEqual([full.status, jsonOf(full).error], [400, 'full-map']);

    // «Без спойлеров»: слова «сцена» (17) и «концовка» (18) не отдаются, остальные — как были
    assert.strictEqual((await post('boris', { fp: MAIL_FP, x: 1, y: 1, t: 1, w: 17 })).status, 200);
    assert.strictEqual((await post('boris', { fp: MAIL_FP, x: 1, y: 2, t: 4, w: 18 })).status, 200);
    assert.strictEqual((await post('boris', { fp: MAIL_FP, x: 1, y: 3, t: 4, w: 1 })).status, 200);
    assert.deepStrictEqual((await list('vera')).filter((n) => n.mine === false).map((n) => n.w).sort((a, b) => a - b), [1, 17, 18]);
    assert.deepStrictEqual((await list('vera', '&nospoil=1')).filter((n) => n.mine === false).map((n) => n.w), [1]);

    // Блокировка в любую сторону: записок друг друга нет, «помогло» — «нет»
    const boriss = (await list('vera')).find((n) => n.w === 1 && !n.mine);
    assert.strictEqual((await api('vera', 'PUT', `/api/account/blocks/${borisId}`)).status, 200);
    assert.deepStrictEqual([(await list('boris')).filter((n) => !n.mine).length, (await list('vera')).filter((n) => !n.mine).length], [0, 0]);
    assert.strictEqual((await send('POST', `${base('vera')}/${boriss.id}/helped`)).status, 404);
    assert.strictEqual((await api('vera', 'DELETE', `/api/account/blocks/${borisId}`)).status, 200);
    assert.ok((await list('boris')).some((n) => !n.mine));

    // Ограниченному человеку, которому игру закрыли, ключ записи не годится; записки закрытого автора другим не видны
    assert.strictEqual((await call('PUT', `/api/users/${borisId}/games`, { json: { limited: true, games: [GAME] } })).status, 200);
    assert.strictEqual((await send('GET', `${base('boris')}?fp=${encodeURIComponent(MAIL_FP)}`)).status, 403);
    assert.deepStrictEqual((await list('vera')).filter((n) => !n.mine), [], 'автору игра больше не открыта — его записок нет');
    assert.strictEqual((await call('PUT', `/api/users/${borisId}/games`, { json: { limited: false, games: [] } })).status, 200);

    // Убирает только автор
    const boriss2 = (await list('vera')).find((n) => n.w === 1 && !n.mine);
    assert.strictEqual((await send('DELETE', `${base('vera')}/${boriss2.id}`)).status, 404);
    assert.strictEqual((await send('DELETE', `${base('boris')}/${boriss2.id}`)).status, 200);
    assert.ok(!(await list('vera')).some((n) => n.id === boriss2.id));

    // «Мои записки»: сколько и убрать все (только свои)
    const mineOf = (who) => api(who, 'GET', '/api/map-notes/mine');
    assert.deepStrictEqual([(await mineOf('vera')).data, (await mineOf('boris')).data], [{ n: 3 }, { n: 2 }]);
    assert.deepStrictEqual((await api('vera', 'DELETE', '/api/map-notes/mine')).data, { removed: 3 });
    assert.deepStrictEqual([(await mineOf('vera')).data, (await mineOf('boris')).data], [{ n: 0 }, { n: 2 }]);

    // Дальше — службой: «на сегодня хватит» (15 новых за сутки) и «в игре уже 40»
    const day = Date.now();
    for (let i = 0; i < 15; i++) await db.run("INSERT INTO map_notes (game_id, fp, x, y, author, id, tpl, created_at) VALUES ('Other_G', ?, 0, 0, ?, ?, 9, ?)", [`1:${i + 1}:5x5x1`, veraId, `daynote${String(i).padStart(5, '0')}`, day]);
    assert.deepStrictEqual(await mapNotesSvc.add(veraId, SAVE_GAME, { fp: MAIL_FP, x: 2, y: 2, t: 9 }), { error: 'slow' });
    await db.run('UPDATE map_notes SET created_at = ?', [day - 3 * 24 * 3600e3]);
    for (let i = 0; i < 40; i++) await db.run("INSERT INTO map_notes (game_id, fp, x, y, author, id, tpl, created_at) VALUES (?, ?, 0, 0, ?, ?, 9, 1)", [SAVE_GAME, `1:${i + 1}:5x5x1`, veraId, `gamenote${String(i).padStart(5, '0')}`]);
    assert.deepStrictEqual(await mapNotesSvc.add(veraId, SAVE_GAME, { fp: MAIL_FP, x: 2, y: 2, t: 9 }), { error: 'full-game' });
    await db.run('DELETE FROM map_notes');

    // Частота: больше 20 записей в минуту с человека — 429, слой молчит
    const statuses = [];
    for (let i = 0; i < 25; i++) statuses.push((await post('owner', {})).status);
    assert.deepStrictEqual([statuses[0], statuses[24]], [400, 429]);
});
test('Telegram: «сообщений от людей» нет — ни вида в настройках, ни отправки; советы и приглашения туда не идут', async () => {
    const telegram = require('./src/services/telegram.js');
    const invitesRoute = require('./src/routes/invites.js');
    assert.deepStrictEqual(telegram.KINDS, ['uploads', 'backup', 'problems']);
    assert.strictEqual(telegram.tellFromPerson, undefined);
    assert.deepStrictEqual(Object.keys(await telegram.prefs()).sort(), ['backup', 'lang', 'library', 'problems', 'uploads']);
    assert.ok(!('tell' in friendMailSvc.deps) && !('tgAllowed' in friendMailSvc), 'советы друзьям — без Telegram');
    assert.ok(!('telegram' in invitesRoute.deps) && !('MAX_TG_HOUR' in invitesRoute), 'приглашения — без Telegram');
});
test('советы друзьям: один на человека и игру, получает только тот, кому игра открыта и нет блокировки; «Спасибо» / «Уже играл» / «Не моё» окончательны', async (t) => {
    const { veraId, borisId, jsonOf, api, db } = await mailSetup(t);
    const sentEvents = [];
    t.mock.method(friendMailSvc.deps, 'emit', (to, event, payload) => { sentEvents.push([to, event, payload]); });
    const rec = (who, body) => api(who, 'POST', '/api/friendmail/recommend', body);
    const inbox = async (who) => (await api(who, 'GET', '/api/friendmail/inbox')).data;
    const settle = () => new Promise((r) => setTimeout(r, 30));

    // Кому можно: люди, которым игра открыта, без себя; закрытая и несуществующая игра — 404
    assert.deepStrictEqual((await api('vera', 'GET', `/api/friendmail/people?game=${SAVE_GAME}`)).data.map((p) => p.id).sort(), ['owner', borisId].sort());
    assert.strictEqual((await api('vera', 'GET', '/api/friendmail/people?game=No_Such_Game')).status, 404);
    assert.strictEqual((await api('owner', 'GET', '/api/friendmail/people?game=No_Such_Game')).status, 404);
    assert.strictEqual((await api('vera', 'GET', '/api/friendmail/people')).status, 404);

    // Совет: строка чистится; получателю — событие
    const first = await rec('vera', { game: SAVE_GAME, to: borisId, line: '  первая   концовка —\n огонь  ' });
    assert.deepStrictEqual([first.status, first.data], [200, { ok: true }]);
    await settle();
    assert.deepStrictEqual(sentEvents.filter((e) => e[0] === borisId), [[borisId, 'friendmail-changed', { kind: 'rec' }]]);
    const dup = await rec('vera', { game: SAVE_GAME, to: borisId, line: 'ещё раз' });
    assert.deepStrictEqual([dup.status, dup.data.reason], [409, 'already']);
    for (const to of [veraId, 'owner-no', 'u' + '0'.repeat(16), 7]) assert.strictEqual((await rec('vera', { game: SAVE_GAME, to })).status, 404, String(to));
    assert.strictEqual((await rec('vera', { game: SAVE_GAME, to: 'owner', line: 5 })).status, 400);

    // Получатель видит имя отправителя, строку, но не id и не дату ответа
    const box = await inbox('boris');
    assert.deepStrictEqual(box.pics, []);
    assert.deepStrictEqual(box.recs.map(({ id, at, ...r }) => r), [{ game: SAVE_GAME, from: { name: '#2' }, line: 'первая концовка — огонь' }]);
    assert.ok(!JSON.stringify(box).includes(veraId));
    assert.deepStrictEqual((await api('vera', 'GET', `/api/friendmail/sent?game=${SAVE_GAME}`)).data.map(({ at, ...r }) => r), [{ to: borisId, name: '#3', answer: '' }]);
    assert.deepStrictEqual((await inbox('vera')).recs, []);

    // Блокировка Борисом: совет пропадает из ящика, ответить нельзя, Вере — «не найден»
    const recId = box.recs[0].id;
    assert.strictEqual((await api('boris', 'PUT', `/api/account/blocks/${veraId}`)).status, 200);
    assert.deepStrictEqual([(await inbox('boris')).recs.length, (await api('boris', 'POST', `/api/friendmail/recommend/${recId}/answer`, { answer: 'thanks' })).status], [0, 404]);
    assert.strictEqual((await api('boris', 'DELETE', `/api/account/blocks/${veraId}`)).status, 200);
    // Игра Борису закрыта: ящик пуст, нового совета ему нет
    assert.strictEqual((await call('PUT', `/api/users/${borisId}/games`, { json: { limited: true, games: [GAME] } })).status, 200);
    assert.deepStrictEqual([(await inbox('boris')).recs.length, (await api('boris', 'POST', `/api/friendmail/recommend/${recId}/answer`, { answer: 'thanks' })).status, (await rec('owner', { game: SAVE_GAME, to: borisId })).status], [0, 404, 404]);
    assert.strictEqual((await call('PUT', `/api/users/${borisId}/games`, { json: { limited: false, games: [] } })).status, 200);

    // Ответ: чужой id, неизвестное слово — 404; верный — один раз; отправитель получает событие с именем и словом
    for (const answer of ['', 'dismiss', 7]) assert.strictEqual((await api('boris', 'POST', `/api/friendmail/recommend/${recId}/answer`, { answer })).status, 404);
    assert.strictEqual((await api('vera', 'POST', `/api/friendmail/recommend/${recId}/answer`, { answer: 'thanks' })).status, 404, 'отвечает только получатель');
    sentEvents.length = 0;
    assert.deepStrictEqual((await api('boris', 'POST', `/api/friendmail/recommend/${recId}/answer`, { answer: 'played' })).data, { ok: true });
    assert.deepStrictEqual(sentEvents, [[veraId, 'friendmail-answer', { game: SAVE_GAME, name: '#3', answer: 'played' }], [borisId, 'friendmail-changed', { kind: 'rec' }]]);
    assert.strictEqual((await api('boris', 'POST', `/api/friendmail/recommend/${recId}/answer`, { answer: 'nope' })).status, 404, 'ответ окончательный');
    assert.deepStrictEqual((await inbox('boris')).recs, []);
    assert.deepStrictEqual((await api('vera', 'GET', `/api/friendmail/sent?game=${SAVE_GAME}`)).data.map((r) => r.answer), ['played']);
    // Отозвать после ответа нельзя; без ответа — можно, и тогда ящик получателя пуст
    assert.deepStrictEqual((await api('vera', 'DELETE', `/api/friendmail/recommend?game=${SAVE_GAME}&to=${borisId}`)).data, { ok: false });
    assert.strictEqual((await rec('owner', { game: SAVE_GAME, to: veraId })).status, 200);
    assert.deepStrictEqual((await api('owner', 'DELETE', `/api/friendmail/recommend?game=${SAVE_GAME}&to=${veraId}`)).data, { ok: true });
    assert.deepStrictEqual([(await inbox('vera')).recs.length, (await api('owner', 'DELETE', `/api/friendmail/recommend?game=${SAVE_GAME}&to=${veraId}`)).data], [0, { ok: false }]);

    // «Не моё» — тоже окончательно: повторно та же пара и игра не проходит
    assert.strictEqual((await rec('owner', { game: SAVE_GAME, to: borisId })).status, 200);
    const ownerRec = (await inbox('boris')).recs[0].id;
    assert.strictEqual((await api('boris', 'POST', `/api/friendmail/recommend/${ownerRec}/answer`, { answer: 'nope' })).status, 200);
    assert.strictEqual((await rec('owner', { game: SAVE_GAME, to: borisId })).status, 409);

    // Не больше 5 советов одному человеку за сутки (разные игры) — 429
    for (let i = 0; i < 5; i++) await db.run("INSERT INTO friendmail_recs (from_id, to_id, game_id, id, created_at) VALUES (?, ?, ?, ?, ?)", [veraId, 'owner', `Pair_G${i}`, `pairrec${String(i).padStart(5, '0')}`, Date.now()]);
    const slow = await rec('vera', { game: SAVE_GAME, to: 'owner' });
    assert.deepStrictEqual([slow.status, slow.data.reason], [429, 'slow']);
    await db.run("DELETE FROM friendmail_recs WHERE game_id LIKE 'Pair_G%'");

    // Старое уходит: неотвеченные и отвеченные давно советы, старые картинки
    const old = Date.now() - 61 * 24 * 3600e3;
    await db.run("INSERT INTO friendmail_recs (from_id, to_id, game_id, id, created_at) VALUES (?, 'owner', 'Old_A', 'oldrecunans1', ?), (?, 'owner', 'Old_B', 'oldrecnewans', ?)", [veraId, old, veraId, old]);
    await db.run("UPDATE friendmail_recs SET answer = 'thanks', answered_at = ? WHERE game_id = 'Old_B'", [Date.now()]);
    await db.run("INSERT INTO friendmail_pics (id, to_id, from_id, game_id, kind, ref, created_at) VALUES ('oldpic000001', 'owner', ?, 'Old_A', 'frame', 'a.png', ?), ('newpic000001', 'owner', ?, 'Old_A', 'frame', 'a.png', ?)", [veraId, old, veraId, Date.now()]);
    assert.strictEqual(await friendMailSvc.sweep(), 2);
    assert.deepStrictEqual((await db.all("SELECT id FROM friendmail_recs WHERE game_id LIKE 'Old_%'")).map((r) => r.id), ['oldrecnewans']);
    assert.deepStrictEqual((await db.all("SELECT id FROM friendmail_pics WHERE game_id = 'Old_A'")).map((r) => r.id), ['newpic000001']);
});
test('картинки друзьям: момент и кадр галереи — ссылкой; свой доступ, «Не показывать» и блокировка получателя; отмена, «убрать», предел ящика', async (t) => {
    const { veraId, borisId, keys, send, jsonOf, api, db, personStores } = await mailSetup(t);
    const events = [];
    t.mock.method(friendMailSvc.deps, 'emit', (to, event, payload) => { events.push([to, event, payload]); });
    const pic = (who, body) => api(who, 'POST', '/api/friendmail/picture', body);
    const inbox = async (who) => (await api(who, 'GET', '/api/friendmail/inbox')).data;

    // Момент Веры (через сервер игр) и кадр в галерее игры
    assert.strictEqual((await send('POST', `/marks/${keys.vera}/${SAVE_GAME}`, { label: 'Моя точка', map: 'Map', value: '{"by":"v"}', thumb: JPG, playtime: 5 })).status, 200);
    const veraMarks = personStores.storesFor({ id: veraId }).marks;
    const markId = (await veraMarks.list(SAVE_GAME)).find((m) => m.kind === 'mark').id;
    const www = path.join(root, SAVE_GAME, 'www');
    fs.mkdirSync(path.join(www, 'img', 'pictures'), { recursive: true });
    fs.writeFileSync(path.join(www, 'img', 'pictures', 'mine.png'), PNG);
    const gallery = require('./src/services/gallery.js');
    t.after(() => gallery.forget(SAVE_GAME));
    await gallery.forget(SAVE_GAME);
    await gallery.build(SAVE_GAME).promise;
    const FRAME = 'img/pictures/mine.png';

    // Неверное: чужая ссылка, выход из папки, адрес не из папки игры, кадра нет, момента нет, неизвестный вид, нет получателя
    for (const body of [
        { kind: 'mark', ref: 'zzzzzzzzzz' }, { kind: 'mark', ref: '..' }, { kind: 'frame', ref: '../x.png' }, { kind: 'frame', ref: '@other/1' },
        { kind: 'frame', ref: 'img/none.png' }, { kind: 'frame', ref: 'x'.repeat(1001) }, { kind: 'copy', ref: FRAME }, { kind: 'frame', ref: 5 }, { kind: 'frame', ref: FRAME, caption: 5 },
    ]) assert.strictEqual((await pic('vera', { game: SAVE_GAME, to: borisId, ...body })).status, 400, JSON.stringify(body));
    for (const to of [veraId, 'owner-no', undefined]) assert.strictEqual((await pic('vera', { game: SAVE_GAME, to, kind: 'frame', ref: FRAME })).status, 404);
    assert.strictEqual((await pic('vera', { game: 'No_Such_Game', to: borisId, kind: 'frame', ref: FRAME })).status, 404);
    assert.deepStrictEqual((await inbox('boris')).pics, []);

    // Момент уходит ссылкой: подпись чистится, получатель видит имя и адреса, файл читается из хранилища отправителя
    const sentMark = await pic('vera', { game: SAVE_GAME, to: borisId, kind: 'mark', ref: markId, caption: '  вот   здесь\t' });
    assert.deepStrictEqual([sentMark.status, sentMark.data.ok], [200, true]);
    assert.deepStrictEqual(events.filter((e) => e[0] === borisId), [[borisId, 'friendmail-changed', { kind: 'pic' }]]);
    const box = await inbox('boris');
    const m = box.pics[0];
    assert.deepStrictEqual({ ...m, id: 'x', at: 0 }, { id: 'x', game: SAVE_GAME, kind: 'mark', from: { name: '#2' }, caption: 'вот здесь', at: 0, seen: false, thumb: `/api/friendmail/picture/${sentMark.data.id}/thumb`, full: `/api/friendmail/picture/${sentMark.data.id}/full` });
    assert.ok(!JSON.stringify(box).includes(veraId) && !JSON.stringify(box).includes(markId), 'ни id человека, ни id момента наружу не идут');
    const thumb = await api('boris', 'GET', m.thumb);
    assert.deepStrictEqual([thumb.status, thumb.raw.subarray(0, 2).toString('hex')], [200, 'ffd8']);
    assert.strictEqual((await api('boris', 'GET', m.full)).status, 200);
    assert.strictEqual((await api('owner', 'GET', m.thumb)).status, 404, 'файл отдаётся только получателю');
    assert.strictEqual((await api('vera', 'GET', m.thumb)).status, 404);

    // «Просмотрено»: бейдж гаснет
    assert.deepStrictEqual((await api('boris', 'POST', '/api/friendmail/seen', { game: SAVE_GAME })).data, { ok: true });
    assert.deepStrictEqual((await inbox('boris')).pics.map((p) => p.seen), [true]);

    // Игра Борису закрыта: картинок нет, файл не отдаётся; вернули — всё на месте
    assert.strictEqual((await call('PUT', `/api/users/${borisId}/games`, { json: { limited: true, games: [GAME] } })).status, 200);
    assert.deepStrictEqual([(await inbox('boris')).pics.length, (await api('boris', 'GET', m.thumb)).status], [0, 404]);
    assert.strictEqual((await call('PUT', `/api/users/${borisId}/games`, { json: { limited: false, games: [] } })).status, 200);
    // Блокировка получателя — молча
    assert.strictEqual((await api('boris', 'PUT', `/api/account/blocks/${veraId}`)).status, 200);
    assert.deepStrictEqual([(await inbox('boris')).pics.length, (await api('boris', 'GET', m.thumb)).status], [0, 404]);
    assert.strictEqual((await api('boris', 'DELETE', `/api/account/blocks/${veraId}`)).status, 200);

    // Отправитель убрал момент — пропал и у друга, строка стёрта
    assert.ok(await veraMarks.remove(SAVE_GAME, markId));
    assert.deepStrictEqual([(await inbox('boris')).pics.length, (await db.all("SELECT 1 FROM friendmail_pics WHERE kind = 'mark'")).length], [0, 0]);

    // Кадр галереи: адреса — галерея Бориса, по его доступу
    const frame = await pic('vera', { game: SAVE_GAME, to: borisId, kind: 'frame', ref: FRAME });
    assert.strictEqual(frame.status, 200);
    const f = (await inbox('boris')).pics[0];
    assert.deepStrictEqual([f.kind, f.thumb, f.full, f.hidden, f.veil], ['frame', `/api/gallery/${SAVE_GAME}/thumb?f=${encodeURIComponent(FRAME)}`, `/api/gallery/${SAVE_GAME}/image?f=${encodeURIComponent(FRAME)}`, undefined, undefined]);
    assert.strictEqual((await api('boris', 'GET', f.thumb)).status, 200);

    // «Не показывать» у получателя: режим «убрать» — адресов нет; «размывать» — адреса и veil. Отправитель об этом не узнаёт (ответ тот же)
    const hiddenSvc = require('./src/services/hidden.js');
    const files = new Map([[FRAME, 'tag_x']]);
    t.mock.method(gallery, 'filesWithTags', async () => files);
    const mineOf = (mode) => ({ tags: ['x'], mode, match: { picture: (name) => (name === 'tag_x' ? { name: 'x' } : '') }, hide: mode === 'hide' ? ['tag_x'] : [], veil: mode === 'blur' ? ['tag_x'] : [] });
    const hide = t.mock.method(hiddenSvc, 'forPerson', async () => mineOf('hide'));
    const hid = (await inbox('boris')).pics[0];
    assert.deepStrictEqual([hid.hidden, hid.thumb, hid.full, hid.caption], [{ name: 'x' }, undefined, undefined, '']);
    hide.mock.mockImplementation(async () => mineOf('blur'));
    const veil = (await inbox('boris')).pics[0];
    assert.deepStrictEqual([veil.veil, veil.thumb, veil.hidden], [{ name: 'x' }, f.thumb, undefined]);
    hide.mock.restore();
    files.clear();

    // Отмена отправителем и «убрать» получателем; чужую не тронуть
    const id = frame.data.id;
    assert.strictEqual((await api('owner', 'DELETE', `/api/friendmail/picture/${id}`)).status, 404);
    events.length = 0;
    assert.deepStrictEqual((await api('vera', 'DELETE', `/api/friendmail/picture/${id}`)).data, { ok: true });
    assert.deepStrictEqual(events.filter((e) => e[0] === borisId), [[borisId, 'friendmail-changed', { kind: 'pic' }]]);
    assert.strictEqual((await api('vera', 'DELETE', `/api/friendmail/picture/${id}`)).status, 404);
    const again = await pic('vera', { game: SAVE_GAME, to: borisId, kind: 'frame', ref: FRAME });
    assert.deepStrictEqual((await api('boris', 'DELETE', `/api/friendmail/picture/${again.data.id}`)).data, { ok: true });
    assert.deepStrictEqual((await inbox('boris')).pics, []);

    // В ящике не больше 50: старшие уходят; по паре — не больше 10 за сутки
    for (let i = 0; i < 55; i++) await db.run("INSERT INTO friendmail_pics (id, to_id, from_id, game_id, kind, ref, created_at) VALUES (?, ?, 'owner', 'Other_G', 'frame', 'a.png', ?)", [`box${String(i).padStart(9, '0')}`, borisId, 1000 + i]);
    assert.strictEqual((await pic('vera', { game: SAVE_GAME, to: borisId, kind: 'frame', ref: FRAME })).status, 200);
    const left = await db.all('SELECT id FROM friendmail_pics WHERE to_id = ? ORDER BY created_at', [borisId]);
    assert.deepStrictEqual([left.length, left[0].id], [50, 'box000000006']);
    await db.run('DELETE FROM friendmail_pics');
    for (let i = 0; i < 10; i++) await db.run("INSERT INTO friendmail_pics (id, to_id, from_id, game_id, kind, ref, created_at) VALUES (?, ?, ?, 'Other_G', 'frame', 'a.png', ?)", [`pair${String(i).padStart(8, '0')}`, borisId, veraId, Date.now()]);
    const slow = await pic('vera', { game: SAVE_GAME, to: borisId, kind: 'frame', ref: FRAME });
    assert.deepStrictEqual([slow.status, slow.data.reason], [429, 'slow']);
});
test('письма друзьям: два совета разом — один 409; после блокировки получателем «Отправленные» пусты; сбой чтения момента не стирает картинку', async (t) => {
    const { veraId, borisId, keys, send, api, db, personStores } = await mailSetup(t);
    const [a, b] = await Promise.all([1, 2].map(() => api('vera', 'POST', '/api/friendmail/recommend', { game: SAVE_GAME, to: borisId })));
    assert.deepStrictEqual([a.status, b.status].sort(), [200, 409]);
    assert.strictEqual((await db.all('SELECT 1 FROM friendmail_recs WHERE from_id = ?', [veraId])).length, 1);

    // Блокировка получателем: отправитель не видит ни имени, ни ответа
    assert.strictEqual((await api('vera', 'GET', `/api/friendmail/sent?game=${SAVE_GAME}`)).data.length, 1);
    assert.strictEqual((await api('boris', 'PUT', `/api/account/blocks/${veraId}`)).status, 200);
    assert.deepStrictEqual((await api('vera', 'GET', `/api/friendmail/sent?game=${SAVE_GAME}`)).data, []);
    assert.strictEqual((await api('boris', 'DELETE', `/api/account/blocks/${veraId}`)).status, 200);

    // Момент: ошибка хранилища — строка остаётся, ясное «файла нет» — стирается
    assert.strictEqual((await send('POST', `/marks/${keys.vera}/${SAVE_GAME}`, { label: 'Точка', map: 'Map', value: '{"by":"v"}', thumb: JPG, playtime: 5 })).status, 200);
    const markId = (await personStores.storesFor({ id: veraId }).marks.list(SAVE_GAME)).find((m) => m.kind === 'mark').id;
    const sentPic = await api('vera', 'POST', '/api/friendmail/picture', { game: SAVE_GAME, to: borisId, kind: 'mark', ref: markId });
    assert.strictEqual(sentPic.status, 200);
    const realStores = friendMailSvc.deps.storesFor;
    friendMailSvc.deps.storesFor = () => ({ marks: { shot: async () => { throw new Error('EIO'); } } });
    try {
        assert.deepStrictEqual([(await api('boris', 'GET', '/api/friendmail/inbox')).data.pics.length, (await db.all("SELECT 1 FROM friendmail_pics WHERE kind = 'mark'")).length], [0, 1]);
        friendMailSvc.deps.storesFor = () => ({ marks: { shot: async () => null } });
        await api('boris', 'GET', '/api/friendmail/inbox');
        assert.strictEqual((await db.all("SELECT 1 FROM friendmail_pics WHERE kind = 'mark'")).length, 0);
    } finally { friendMailSvc.deps.storesFor = realStores; }
});
test('советы и записки: права человека — маршруты в списке, чужая закрытая игра отвечает как несуществующая', async (t) => {
    const { borisId, api } = await mailSetup(t);
    for (const [method, url] of [['GET', '/friendmail/inbox'], ['POST', '/friendmail/seen'], ['GET', '/friendmail/people?game=x'], ['GET', '/map-notes/mine'], ['DELETE', '/map-notes/mine'], ['POST', '/friendmail/picture'], ['POST', '/friendmail/recommend'], ['DELETE', '/friendmail/picture/aaaaaaaaaaaa'], ['GET', '/friendmail/picture/aaaaaaaaaaaa/thumb'], ['POST', '/friendmail/recommend/aaaaaaaaaaaa/answer']]) {
        assert.ok(access.userMay(method, url.split('?')[0], {}), `${method} ${url}`);
    }
    assert.strictEqual((await call('PUT', `/api/users/${borisId}/games`, { json: { limited: true, games: [GAME] } })).status, 200);
    // Названа закрытая игра — как несуществующая, до самого маршрута
    assert.strictEqual((await api('boris', 'GET', `/api/friendmail/people?game=${SAVE_GAME}`)).status, 404);
    assert.strictEqual((await api('boris', 'POST', '/api/friendmail/recommend', { game: SAVE_GAME, to: 'owner' })).status, 404);
    assert.strictEqual((await api('boris', 'POST', '/api/friendmail/picture', { game: SAVE_GAME, to: 'owner', kind: 'frame', ref: 'a.png' })).status, 404);
    // Пароль не выбран — всё закрыто, как остальное
    assert.ok(!access.userMay('GET', '/friendmail/inbox', { mustChange: true }));
});
test('«Кадр собран неправильно»: убрать и вернуть может только владелец; человек видит убранные кадры одной игры, но не весь список', async (t) => {
    const { api } = await mailSetup(t);
    const file = '@cg/test/frame.png';
    // Оглавление игры в тесте не собрано: «знаю» подменяем (убрать можно только кадр из оглавления)
    const gallery = require('./src/services/gallery.js');
    const known = new Set([file]);
    const knows = gallery.knows;
    gallery.knows = async (id, rel) => known.has(rel);
    t.after(() => { gallery.knows = knows; });
    t.after(async () => { await call('POST', '/api/pictures/broken', { json: { game: GAME, file, broken: false } }); });
    const mark = (who, body) => (who ? api(who, 'POST', '/api/pictures/broken', body) : call('POST', '/api/pictures/broken', { json: body }));
    assert.strictEqual((await mark('boris', { game: GAME, file, broken: true })).status, 403, 'человек кадр не убирает');
    assert.strictEqual((await api('boris', 'GET', '/api/pictures/broken')).status, 403, 'весь список — только владельцу');
    // Плохой запрос: чужая запись вместо id игры, пустой файл, не булево
    for (const body of [{ game: '../x', file, broken: true }, { game: GAME, file: '', broken: true }, { game: GAME, file, broken: 'yes' }]) {
        assert.strictEqual((await mark(null, body)).status, 400, JSON.stringify(body));
    }
    assert.strictEqual((await call('GET', '/api/pictures/broken?game=..%2Fx')).status, 400);
    assert.strictEqual((await mark(null, { game: GAME, file: '@cg/none.png', broken: true })).status, 400, 'кадра нет в оглавлении');
    assert.strictEqual((await mark(null, { game: GAME, file, broken: true })).status, 200);
    assert.deepStrictEqual((await call('GET', `/api/pictures/broken?game=${GAME}`)).data.files, [file]);
    assert.deepStrictEqual((await api('boris', 'GET', `/api/pictures/broken?game=${GAME}`)).data.files, [file], 'человеку одной игры список скрытых кадров виден');
    assert.ok((await call('GET', '/api/pictures/broken')).data.frames.some((f) => f.game === GAME && f.file === file));
    assert.strictEqual((await mark(null, { game: GAME, file, broken: false })).status, 200);
    assert.deepStrictEqual((await call('GET', `/api/pictures/broken?game=${GAME}`)).data.files, [], 'кадр вернулся');
});
test('настройки: свой список запретов — владельцу виден и правится, в базе зашифрован, действует сразу; .env главнее; человеку закрыт и в ответах его нет', async (t) => {
    const bans = require('./src/utils/blockedTags.js');
    const { unseal } = require('./src/utils/secrets.js');
    const env = process.env.BLOCKED_TAGS;
    delete process.env.BLOCKED_TAGS;
    t.after(async () => { await call('POST', '/api/settings/blocked', { json: { key: '' } }); if (env !== undefined) process.env.BLOCKED_TAGS = env; else delete process.env.BLOCKED_TAGS; });
    t.after(dropUsers);
    assert.deepStrictEqual((await call('GET', '/api/settings')).data.blocked, { set: false, fromEnv: false, tail: '', list: '', also: [] });
    assert.ok(!bans.blockedTitle('Game zzhttpban'));
    const bad = await call('POST', '/api/settings/blocked', { json: { key: 'a' } });
    assert.deepStrictEqual([bad.status, bad.data.reason], [400, 'bad'], 'одна буква закрыла бы пол-библиотеки');
    for (const key of ['!!', 'a b']) assert.strictEqual((await call('POST', '/api/settings/blocked', { json: { key } })).status, 400, `«${key}» — не слово`);
    assert.strictEqual((await call('POST', '/api/settings/blocked', { json: { key: Array.from({ length: 501 }, (_, i) => `tag${i}`).join('\n') } })).status, 400);
    // Запятые и пустые строки приводятся к строкам; ответ — тот, что вернётся при следующем открытии окна
    const saved = await call('POST', '/api/settings/blocked', { json: { key: ' zzhttpban, Foo-Bar\n\nzzhttpban ' } });
    assert.strictEqual(saved.status, 200);
    assert.deepStrictEqual(saved.data.blocked, { set: true, fromEnv: false, tail: '', list: 'zzhttpban\nFoo-Bar', also: [] });
    assert.deepStrictEqual((await call('GET', '/api/settings')).data.blocked.list, 'zzhttpban\nFoo-Bar');
    // Сразу, без перезапуска: и теги, и названия
    assert.ok(bans.blockedTitle('Game zzhttpban') && bans.blockedTag('female:foo bar') && !bans.blockedTitle('Game'));
    // В базе — зашифрованным, как остальные секреты
    const stored = (await dbService.get().get("SELECT value FROM settings WHERE key = 'blocked_tags'")).value;
    assert.ok(stored.startsWith('enc1:') && !stored.includes('zzhttpban'));
    assert.strictEqual(unseal(stored, 'blocked_tags'), 'zzhttpban\nFoo-Bar');
    // Обычный человек: ни прочитать, ни записать, ни стереть; в его ответах списка нет
    await addUser('Wanda', 'wanda-pass-1');
    const wanda = cookieFrom(await loginAs('wanda', 'wanda-pass-1')).value;
    for (const [m, p, json] of [['GET', '/api/settings'], ['POST', '/api/settings/blocked', { key: '' }], ['POST', '/api/settings/blocked', { key: 'mine' }]]) {
        const res = await call(m, p, { ...withCookie(wanda), json });
        assert.deepStrictEqual([res.status, res.data?.reason], [403, 'owner-only'], `${m} ${p}`);
        assert.ok(!JSON.stringify(res.data).includes('zzhttpban'), 'список не утёк');
    }
    assert.strictEqual(bans.blockedTitle('Game zzhttpban'), true, 'человек ничего не стёр');
    // .env главнее: менять из «Настроек» нельзя, действует он
    process.env.BLOCKED_TAGS = 'zzenvban';
    bans.ownerRefresh();   // .env читается при запуске; на ходу его правит только тест
    const fromEnv = await call('GET', '/api/settings');
    assert.deepStrictEqual(fromEnv.data.blocked, { set: true, fromEnv: true, tail: '', list: 'zzenvban', also: [] });
    assert.strictEqual((await call('POST', '/api/settings/blocked', { json: { key: 'other' } })).status, 409);
    assert.ok(bans.blockedTag('zzenvban') && !bans.blockedTag('zzhttpban'));
    delete process.env.BLOCKED_TAGS;
    bans.ownerRefresh();
    // Очистить — запретов владельца нет, встроенные на месте
    assert.strictEqual((await call('POST', '/api/settings/blocked', { json: { key: '' } })).data.blocked.set, false);
    assert.ok(!bans.blockedTitle('Game zzhttpban') && bans.blockedTitle('こども') && bans.blockedWord('toddler'));
    assert.strictEqual((await dbService.get().get("SELECT value FROM settings WHERE key = 'blocked_tags'")), undefined);
});
