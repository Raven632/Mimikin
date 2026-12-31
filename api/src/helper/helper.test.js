const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFile } = require('child_process');
const protocol = require('./protocol.js');
const { packLease, sha256 } = require('./lease.js');
const sceneCompose = require('../services/sceneCompose.js');
const { SourceCache } = require('./cache.js');
const { composeJob } = require('./compose.js');
const { start, tmpfsOf } = require('./main.js');
const { fakeEmbed, fakeTagRaw, fakeDetector, fakeTags } = require('./helper.fakeChild.js');
const faces = require('../services/galleryFaces.js');
const tags = require('../services/galleryTags.js');
const vision = require('../services/galleryVision.js');

// Помощник разбора против поддельного сервера в том же процессе (с подписью). Модели поддельные — детерминированные числа
// (helper.fakeChild.js), ffmpeg настоящий, лица идут через настоящий frameRows. Видеокарта и модели в 480 МБ не нужны

const KEY = protocol.newKey();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (cond, ms = 8000, what = 'условие') => {
    const end = Date.now() + ms;
    while (!cond()) {
        if (Date.now() > end) throw new Error(`не дождались: ${what}`);
        await sleep(10);
    }
};

// Настоящая PNG без внешних программ: w×h, цвет из seed
function png(w, h, seed = 1) {
    const crc = (b) => { const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(b)); return c; };
    const chunk = (type, data) => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length);
        const body = Buffer.concat([Buffer.from(type), data]);
        return Buffer.concat([len, body, crc(body)]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const row = 1 + w * 3;
    const raw = Buffer.alloc(row * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const o = y * row + 1 + x * 3;
        raw[o] = (x * 3 + seed * 40) & 255;
        raw[o + 1] = (y * 2 + seed * 70) & 255;
        raw[o + 2] = (x + y + seed * 20) & 255;
    }
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Поддельный сервер: подписывает ответы, проверяет подписи запросов, держит очередь кадров
class FakeServer {
    constructor() {
        this.offset = 0;           // на сколько его часы впереди
        this.todo = [];            // кадры: { kinds, type, bytes, w, h }
        this.leaseCap = 64;
        this.ttl = 60000;
        this.hello = { name: 'тест', kinds: ['embeds', 'tags', 'faces'], lease: { max: 64, ttl: 60000 }, models: [] };
        this.helloStatus = [];     // ответы на первые hello: [{ status, json, unsigned }]
        this.forgeHello = 0;       // столько hello подписать неверно
        this.forgeLease = false;
        this.hellos = [];
        this.helloAt = [];
        this.leasesAtHello = [];   // сколько аренд просили к моменту каждого hello
        this.leases = [];
        this.results = [];
        this.returns = [];
        this.resultsStatus = [];   // ответы на первые части: [{ status, json, wait }]; wait — ответить, когда разрешится
        this.modelHits = [];
        this.models = new Map();   // имя → { bytes, cutAt }
        this.nonces = new Set();
        this.frames = [];          // загруженные кадры: { lease, n, thumb, frame, order }
        this.frameStatus = [];     // ответы на первые загрузки кадра: [{ status, json, unsigned }]
        this.frameGate = null;     // загрузки кадров ждут этого обещания
        this.frameTries = [];      // каждая попытка загрузки: { lease, n, at, status }
        this.blobLog = [];         // какие картинки слоёв отправлены целиком: { lease, sha256 }
        this.order = 0;            // общий счёт событий: кадр раньше чисел
        this.slowBody = null;      // { chunk, gap }: тело аренды идёт кусками с паузой
        this.stallBody = 0;        // столько тел аренды оборвать на середине и замолчать
        this.bad = 0;
        this.seq = 0;
        this.server = http.createServer((req, res) => this.handle(req, res));
    }

    async listen() {
        await new Promise((resolve) => this.server.listen(0, '127.0.0.1', resolve));
        this.url = `http://127.0.0.1:${this.server.address().port}`;
    }

    close() { this.server.closeAllConnections?.(); return new Promise((resolve) => this.server.close(resolve)); }

    now() { return Date.now() + this.offset; }

    // Ответ аренды кусками: байты идут понемногу (медленная сеть) или на середине обрываются без единого байта дальше
    async replySlow(res, nonce, packed) {
        const time = String(this.now());
        res.writeHead(200, {
            'content-type': 'application/octet-stream', 'content-length': packed.body.length, [protocol.HEADERS.time]: time,
            [protocol.HEADERS.sign]: protocol.signResponse(KEY.secret, { nonce, time, status: 200, body: packed.json }),
        });
        const { chunk, gap } = this.slowBody || { chunk: 1000, gap: 10 };
        const stall = this.stallBody > 0 && this.stallBody--;
        for (let at = 0; at < packed.body.length; at += chunk) {
            if (stall && at >= packed.body.length / 2) return;   // молчим: соединение закроет помощник
            res.write(packed.body.subarray(at, at + chunk));
            await sleep(gap);
        }
        res.end();
    }

    reply(res, nonce, status, json, { unsigned = false, forge = false, body = null, signed = null } = {}) {
        const text = body || Buffer.from(json === undefined ? '' : JSON.stringify(json));
        const time = String(this.now());
        const headers = { 'content-type': body ? 'application/octet-stream' : 'application/json' };
        if (!unsigned) {
            headers[protocol.HEADERS.time] = time;
            headers[protocol.HEADERS.sign] = protocol.signResponse(KEY.secret, { nonce: forge ? 'x' : nonce, time, status, body: signed ?? text });
        }
        res.writeHead(status, headers);
        res.end(text);
    }

    async handle(req, res) {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = Buffer.concat(chunks);
        const nonce = req.headers[protocol.HEADERS.nonce];
        const time = req.headers[protocol.HEADERS.time];
        const route = req.url;
        // Кадр подписан по sha256 в заголовке (тело до 17 МБ сервер не читает до проверки подписи)
        const bodySha = req.headers['x-mimikin-body-sha256'];
        const want = protocol.signRequest(KEY.secret, bodySha ? { method: req.method, path: route, time, nonce, bodySha256: bodySha } : { method: req.method, path: route, time, nonce, body });
        if (req.headers[protocol.HEADERS.helper] !== KEY.id || !protocol.same(want, req.headers[protocol.HEADERS.sign] || '')) { this.bad++; return this.reply(res, nonce, 401, { reason: 'sign' }); }
        if (Math.abs(Number(time) - this.now()) > protocol.CLOCK_MS) return this.reply(res, nonce, 401, { reason: 'clock', now: this.now() });
        if (this.nonces.has(nonce)) { this.bad++; return this.reply(res, nonce, 401, { reason: 'nonce' }); }
        this.nonces.add(nonce);
        if (bodySha && sha256(body) !== bodySha) { this.bad++; return this.reply(res, nonce, 400, { reason: 'bad-frame', what: 'body' }); }
        const json = body.length && !bodySha ? JSON.parse(body.toString('utf8')) : null;

        if (route === '/api/helper/hello') {
            this.hellos.push(json);
            this.helloAt.push(Date.now());
            this.leasesAtHello.push(this.leases.length);
            const n = this.hellos.length;
            const scripted = this.helloStatus.shift();
            if (scripted) return scripted.unsigned ? this.reply(res, nonce, scripted.status, scripted.json, { unsigned: true }) : this.reply(res, nonce, scripted.status, scripted.json);
            return this.reply(res, nonce, 200, this.hello, { forge: n <= this.forgeHello });
        }
        if (route === '/api/helper/lease') {
            this.leases.push(json);
            const end = Date.now() + Math.min(json.waitMs, 150);
            while (!this.todo.length && Date.now() < end) await sleep(10);
            if (!this.todo.length) return this.reply(res, nonce, 204, undefined);
            const take = this.todo.splice(0, Math.min(json.max, this.leaseCap));
            const id = `L${++this.seq}`;
            const head = { lease: id, ttl: this.ttl, jobs: take.map((f, n) => ({ n, kinds: f.kinds, type: f.type, size: f.bytes.length, sha256: f.sha || sha256(f.bytes), w: f.w, h: f.h, ...(f.compose ? { compose: f.compose } : {}) })) };
            // Картинки слоёв: каждая целиком один раз на аренду и только если помощник не назвал её в have (как сервер)
            const have = protocol.decodeHave(json.have) || new Set();
            const blobs = [];
            for (const f of take) for (const src of f.sources || []) {
                const sha = sha256(src);
                if (have.has(sha.slice(0, 16)) || f.assumeHave || blobs.some((b) => sha256(b) === sha)) continue;
                blobs.push(src);
                this.blobLog.push({ lease: id, sha256: sha });
            }
            if (blobs.length) head.blobs = blobs.map((b) => ({ sha256: sha256(b), size: b.length }));
            const packed = packLease(head, take.map((f) => f.bytes), blobs);
            this.taken = (this.taken || []).concat([{ id, frames: take }]);
            // Подделка: подпись на шапку другого ответа
            if (this.slowBody || this.stallBody) return this.replySlow(res, nonce, packed);
            return this.reply(res, nonce, 200, undefined, { body: packed.body, signed: this.forgeLease ? Buffer.from('{}') : packed.json });
        }
        const frame = /^\/api\/helper\/lease\/([^/]+)\/frame\/(\d+)$/.exec(route);
        if (frame) {
            await this.frameGate;
            const scripted = this.frameStatus.shift();
            this.frameTries.push({ lease: frame[1], n: Number(frame[2]), at: Date.now(), status: scripted?.status || 200 });
            if (scripted) return this.reply(res, nonce, scripted.status, scripted.json, { unsigned: scripted.unsigned });
            const parts = protocol.parseFrame(body);
            if (!parts) return this.reply(res, nonce, 400, { reason: 'bad-frame', what: 'chunk' });
            this.frames.push({ lease: frame[1], n: Number(frame[2]), ...parts, order: ++this.order });
            return this.reply(res, nonce, 200, { ok: true, late: false });
        }
        const results = /^\/api\/helper\/lease\/([^/]+)\/results$/.exec(route);
        if (results) {
            this.results.push({ lease: results[1], ...json, at: Date.now(), order: ++this.order });
            // withResults — ответ только на часть с готовыми кадрами: пустой «пульс» его не забирает (иначе тест ничего не проверяет)
            const scripted = this.resultsStatus[0]?.withResults && !json.results.length ? null : this.resultsStatus.shift();
            await scripted?.wait;
            if (scripted) return this.reply(res, nonce, scripted.status, scripted.json);
            return this.reply(res, nonce, 200, { accepted: json.results.length, late: 0, rejected: [], ttl: this.ttl });
        }
        const ret = /^\/api\/helper\/lease\/([^/]+)\/return$/.exec(route);
        if (ret) { this.returns.push(ret[1]); return this.reply(res, nonce, 200, { ok: true }); }
        const model = /^\/api\/helper\/models\/(.+)$/.exec(route);
        if (model) {
            const m = this.models.get(decodeURIComponent(model[1]));
            const range = /bytes=(\d+)-/.exec(req.headers.range || '');
            this.modelHits.push({ name: decodeURIComponent(model[1]), from: range ? Number(range[1]) : 0 });
            if (!m) { res.writeHead(404); return res.end(); }
            const from = range ? Number(range[1]) : 0;
            const part = m.bytes.subarray(from);
            res.writeHead(range ? 206 : 200, { 'content-length': part.length });
            // Оборвать на середине первой раздачи: помощник должен докачать
            if (m.cutOnce && !from) { m.cutOnce = false; res.write(part.subarray(0, Math.floor(part.length / 2))); await sleep(20); return res.destroy(); }
            return res.end(part);
        }
        res.writeHead(404);
        res.end();
    }
}

const FAST = { backoffMs: 20, backoffMaxMs: 200, oldMs: 40, pausedMs: 40, modelsMs: 60, heartbeatMs: 60, partMs: 30, partMax: 8, emptyMs: 5, waitMs: 100, stopMs: 1500, firstLease: 4, targetSeconds: 10 };

let live = [];
afterEach(async () => {
    for (const x of live.splice(0)) await x();
});

// Поднять поддельный сервер и помощника
async function setup(t, { server = new FakeServer(), settings = {}, options = {}, timing = {}, delay = 0 } = {}) {
    await server.listen();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-test-'));
    const lines = [];
    const specs = options.specs || [];
    server.hello.models = specs.map((s) => ({ name: s.name, sha256: s.sha256, size: s.size }));
    const helper = start({
        // Склейка выключена, пока тест не попросит её сам (csetup): иначе она включалась бы там, где /tmp в памяти (CI), и не
        // включалась на остальных машинах — и виды в аренде зависели бы от машины
        settings: { url: server.url, key: KEY.key, ep: 'cpu', modelsDir: path.join(dir, 'models'), procs: 1, idleMs: 60000, prep: 2, compose: 0, ...settings },
        log: (m) => lines.push(m),
        timing: { ...FAST, ...timing },
        childFile: path.join(__dirname, 'helper.fakeChild.js'),
        childEnv: { FAKE_DELAY_MS: String(delay) },
        restartMs: 30,
        specs,
        versions: { tags: 'tv', embed: 'ev', faces: 'fv' },
        prepCode: 'prep0',
        app: '7.0.0',
        ffmpeg: { version: 'ffmpeg test', swscale: '', webp: '' },
        tmpDir: path.join(dir, 'tmp'),
        ...options,
    });
    live.push(async () => { await helper.stop(); await server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
    return { server, helper, lines, dir };
}

const thumb = (seed) => ({ kinds: ['embeds', 'tags'], type: 'thumb', bytes: png(64, 64, seed) });
const decodeTags = (text) => protocol.decodePairs(text);

describe('помощник разбора против поддельного сервера', () => {
    test('аренда со входами: ответы такие же, как у общего кода, части идут по порядку, первая аренда не больше 4 кадров', async (t) => {
        const server = new FakeServer();
        const frames = [1, 2, 3, 4, 5, 6].map((s) => thumb(s));
        const face = { kinds: ['faces'], type: 'image', bytes: png(320, 320, 9), w: 320, h: 320 };
        server.todo = [...frames, face];
        const { lines } = await setup(t, { server, delay: 0 });
        await until(() => server.results.reduce((n, r) => n + r.results.length, 0) >= 7, 15000, 'ответы на 7 кадров');
        assert.ok(server.leases[0].max <= 4, `первая аренда — не больше 4, а запросили ${server.leases[0].max}`);
        assert.deepEqual(server.leases[0].kinds, ['embeds', 'tags', 'faces']);
        const byLease = new Map();
        for (const part of server.results) {
            assert.deepEqual(part.versions, { tags: 'tv', embed: 'ev', faces: 'fv', prepCode: 'prep0' });
            byLease.set(part.lease, [...(byLease.get(part.lease) || []), ...part.results]);
        }
        let seen = 0;
        for (const { id, frames: taken } of server.taken) {
            const got = byLease.get(id) || [];
            assert.equal(got.length, taken.length, `аренда ${id}: ответов столько же, сколько кадров`);
            for (const r of got) {
                const f = taken[r.n];
                assert.ok(!r.error, `кадр ${r.n}: без ошибки`);
                // Ожидаемое — тот же общий код, что у сервера: пиксели ffmpeg → числа → провод
                if (f.kinds.includes('embeds')) {
                    const px = await vision.pixels(await spill(f.bytes));
                    assert.equal(r.embeds, protocol.encodeFloats(fakeEmbed(px)), 'вектор: те же байты');
                }
                if (f.kinds.includes('tags')) {
                    const px = await tags.pixels(await spill(f.bytes));
                    assert.equal(r.tags, protocol.encodePairs(fakeTagRaw(px).kept), 'теги: те же байты');
                }
                if (f.kinds.includes('faces')) {
                    const want = await faces.frameRows(await spill(f.bytes), f.w, f.h, { detector: fakeDetector, tags: fakeTags });
                    assert.equal(r.faces.length, want.rows.length);
                    assert.ok(want.rows.length >= 1, 'лицо нашлось, мелкое отброшено');
                    want.rows.forEach((row, i) => {
                        assert.deepEqual(r.faces[i].box, row.box);
                        assert.equal(r.faces[i].tags, protocol.encodePairs(row.kept));
                        assert.equal(r.faces[i].rating, protocol.encodeFloats(row.rating));
                        assert.equal(r.faces[i].luma, row.luma);
                    });
                }
                seen++;
            }
        }
        assert.equal(seen, 7);
        // Журнал — только числа: ни путей временных файлов, ни имён
        assert.ok(!lines.some((l) => /\.(png|webp|jpg)|mimikin-helper|helper-test/.test(l)), lines.join('\n'));
    });

    async function spill(bytes) {
        const f = path.join(os.tmpdir(), `helper-test-spill-${crypto.randomBytes(4).toString('hex')}.png`);
        fs.writeFileSync(f, bytes);
        live.push(() => fs.rmSync(f, { force: true }));
        return f;
    }

    test('пустая часть продлевает аренду, пока кадры считаются; временных файлов не остаётся', async (t) => {
        const server = new FakeServer();
        server.todo = [thumb(1), thumb(2)];
        const { dir } = await setup(t, { server, delay: 500 });
        await until(() => server.results.some((r) => r.results.length === 0), 5000, 'пустая часть');
        await until(() => server.results.reduce((n, r) => n + r.results.length, 0) === 2, 10000, 'оба ответа');
        await sleep(100);
        assert.deepEqual(fs.readdirSync(path.join(dir, 'tmp', 'mimikin-helper')), [], 'файлы кадров удалены сразу');
    });

    test('части ответов: took — время по стене, а не сумма параллельных кадров', async (t) => {
        const server = new FakeServer();
        server.todo = [1, 2, 3, 4].map((x) => thumb(x));
        const t0 = Date.now();
        await setup(t, { server, delay: 150 });
        await until(() => server.results.reduce((n, r) => n + r.results.length, 0) >= 4, 15000, 'ответы на 4 кадра');
        const wall = Date.now() - t0;
        const took = server.results.reduce((n, r) => n + (r.took || 0), 0);
        assert.ok(took > 0 && took <= wall, `took ${took} не больше времени по стене ${wall}`);
    });

    test('результаты 409 (helper-old): аренда закрыта, в журнале одна запись, повторов нет', async (t) => {
        const server = new FakeServer();
        server.todo = [thumb(1), thumb(2)];
        server.resultsStatus = [{ status: 409, json: { reason: 'helper-old' } }];
        const { lines } = await setup(t, { server, delay: 0 });
        await until(() => server.results.length >= 1, 5000, 'первая часть');
        await sleep(400);
        const first = server.results[0].lease;
        assert.equal(server.results.filter((r) => r.lease === first).length, 1, 'ту же аренду не шлют повторно');
        assert.equal(lines.filter((l) => /устаревшим/.test(l)).length, 1, lines.join('\n'));
        assert.ok(!lines.some((l) => /ответы не дошли/.test(l)), 'не «не дошли», а понятная запись');
    });

    test('результаты 429: пауза растёт, в журнале одна запись про паузу', async (t) => {
        const server = new FakeServer();
        server.todo = [thumb(1)];
        server.resultsStatus = [{ status: 429, json: { reason: 'rate' } }, { status: 429, json: { reason: 'rate' } }];
        const { lines } = await setup(t, { server, delay: 0 });
        await until(() => server.results.length >= 3, 15000, 'три части');
        const gaps = server.results.slice(0, 3).map((r, i, a) => (i ? r.at - a[i - 1].at : 0)).slice(1);
        assert.ok(gaps[0] >= 1900 && gaps[1] >= 3900, `паузы ${gaps.join(', ')}`);
        assert.equal(lines.filter((l) => /не частить/.test(l)).length, 1);
    });

    test('hello «устарел» (409): помощник пишет команду и ждёт, а не падает; потом работает', async (t) => {
        const server = new FakeServer();
        server.helloStatus = [{ status: 409, json: { reason: 'helper-old', update: 'docker pull example/helper:7.0.1' } }, { status: 409, json: { reason: 'models-differ' } }];
        server.todo = [thumb(3)];
        const { helper, lines } = await setup(t, { server });
        await until(() => server.hellos.length >= 3, 3000, 'три hello');
        assert.ok(lines.some((l) => l.includes('docker pull example/helper:7.0.1')), lines.join('\n'));
        let exited = false;
        helper.finished.then(() => { exited = true; });
        await until(() => server.results.some((r) => r.results.length), 8000, 'работа после обновления');
        assert.equal(exited, false, 'помощник не завершился');
        assert.equal(server.hellos[0].protocol, protocol.HELPER_PROTOCOL);
        assert.deepEqual(server.hellos[0].models, { tags: 'tv', embed: 'ev', faces: 'fv' });
        assert.equal(server.hellos[0].prepCode, 'prep0');
    });

    test('пауза (423): помощник ждёт и спрашивает снова', async (t) => {
        const server = new FakeServer();
        server.helloStatus = [{ status: 423, json: { reason: 'paused' } }];
        const { lines } = await setup(t, { server });
        await until(() => server.hellos.length >= 2, 3000, 'второй hello');
        assert.ok(lines.some((l) => l.includes('на паузе')));
    });

    test('подделанная подпись ответа сервера: помощник отказывается', async (t) => {
        const server = new FakeServer();
        server.forgeHello = 2;
        server.todo = [thumb(4)];
        const { lines } = await setup(t, { server });
        await until(() => server.hellos.length >= 3, 3000, 'hello после подделок');
        assert.ok(lines.some((l) => l.includes('подпись ответа сервера не сошлась')));
        // Пока ответы hello подделаны, аренд не просили; на настоящий ответ — просят
        assert.deepEqual(server.leasesAtHello.slice(0, 3), [0, 0, 0]);
        await until(() => server.leases.length > 0, 5000, 'аренда после настоящего ответа');
    });

    test('подделанная шапка аренды: кадры не считаются', async (t) => {
        const server = new FakeServer();
        server.forgeLease = true;
        server.todo = [thumb(5)];
        const { lines } = await setup(t, { server });
        await until(() => server.leases.length >= 1, 3000, 'запрос аренды');
        await sleep(300);
        assert.equal(server.results.length, 0, 'ответов нет');
        assert.ok(lines.some((l) => l.includes('подпись ответа сервера не сошлась')));
    });

    test('часы ушли: подписанный 401 clock — помощник берёт поправку и дальше подписывает верно', async (t) => {
        const server = new FakeServer();
        server.offset = 60 * 60 * 1000;
        server.todo = [thumb(6)];
        const { helper } = await setup(t, { server });
        await until(() => server.results.some((r) => r.results.length), 8000, 'работа с поправкой часов');
        assert.ok(Math.abs(helper.state().skew - server.offset) < 2000, `поправка ${helper.state().skew}`);
        assert.equal(server.bad, 0, 'неверных подписей не было');
    });

    test('сервер отвечает 5xx: паузы растут', async (t) => {
        const server = new FakeServer();
        server.helloStatus = [1, 2, 3, 4].map(() => ({ status: 503, json: undefined, unsigned: true }));
        await setup(t, { server, timing: { backoffMs: 40, backoffMaxMs: 400 } });
        await until(() => server.hellos.length >= 5, 5000, 'пять hello');
        const gaps = server.helloAt.slice(1, 5).map((x, i) => x - server.helloAt[i]);
        assert.ok(gaps[1] > gaps[0] && gaps[2] > gaps[1], `паузы ${gaps.join(', ')}`);
    });

    test('SIGTERM (stop): готовое отдаётся, аренды возвращаются, процессы моделей закрыты', async (t) => {
        const server = new FakeServer();
        server.todo = [thumb(1), thumb(2), thumb(3)];
        const { helper } = await setup(t, { server, delay: 400, timing: { heartbeatMs: 5000 } });
        await until(() => server.taken?.length >= 1 && helper.state().inflight > 0, 5000, 'кадры в работе');
        await helper.stop();
        assert.deepEqual(server.returns, server.taken.map((x) => x.id), 'каждая аренда возвращена');
        assert.ok(helper.pool.list.every((p) => !p.child), 'процессы моделей закрыты');
    });

    test('процесс моделей упал: кадр уходит ошибкой model, процесс перезапущен', async (t) => {
        const server = new FakeServer();
        server.leaseCap = 1;
        const crash = { kinds: ['tags'], type: 'thumb', bytes: Buffer.concat([png(64, 64, 2), Buffer.from('CRASHME')]) };
        server.todo = [crash];
        const { lines } = await setup(t, { server });
        // Следующий кадр — только когда упавший уже получил ответ: иначе он мог бы оказаться в том же процессе в момент падения
        await until(() => server.results.some((r) => r.results.length), 10000, 'ответ на упавший кадр');
        server.todo.push(thumb(7));
        await until(() => server.results.reduce((n, r) => n + r.results.length, 0) >= 2, 10000, 'оба ответа');
        const all = server.results.flatMap((r) => r.results);
        assert.deepEqual(all.filter((r) => r.error).map((r) => r.error), ['model']);
        assert.ok(all.some((r) => !r.error && r.embeds), 'следующий кадр посчитан после перезапуска');
        assert.ok(lines.some((l) => l.includes('остановился')));
    });

    test('простой: процесс моделей завершается, следующий кадр запускает его снова', async (t) => {
        const server = new FakeServer();
        server.todo = [thumb(1)];
        const { helper } = await setup(t, { server, settings: { idleMs: 250 } });
        await until(() => server.results.some((r) => r.results.length), 8000, 'первый ответ');
        await until(() => helper.pool.list.every((p) => !p.child), 4000, 'процесс завершился после простоя');
        server.todo.push(thumb(2));
        await until(() => server.results.reduce((n, r) => n + r.results.length, 0) >= 2, 8000, 'ответ после перезапуска');
        assert.ok(server.results.flatMap((r) => r.results).every((r) => !r.error));
    });

    test('кадр не читается или вход не сошёлся с шапкой: error decode', async (t) => {
        const server = new FakeServer();
        server.leaseCap = 4;
        server.todo = [
            { kinds: ['embeds'], type: 'thumb', bytes: Buffer.from('это не картинка') },
            { kinds: ['embeds'], type: 'thumb', bytes: png(64, 64, 3), sha: 'ab'.repeat(32) },
        ];
        await setup(t, { server });
        await until(() => server.results.reduce((n, r) => n + r.results.length, 0) >= 2, 8000, 'ответы');
        assert.deepEqual(server.results.flatMap((r) => r.results).map((r) => r.error), ['decode', 'decode']);
    });

    test('модель с чужим sha256 не принимается, а оборванная докачивается', async (t) => {
        const server = new FakeServer();
        const good = crypto.randomBytes(40000);
        const evil = crypto.randomBytes(40000);
        const specs = [
            { name: 'good.bin', sha256: sha256(good), size: good.length },
            { name: 'evil.bin', sha256: sha256(good.subarray(0, 100)), size: evil.length },
        ];
        server.models.set('good.bin', { bytes: good, cutOnce: true });
        server.models.set('evil.bin', { bytes: evil });
        const { dir, lines } = await setup(t, { server, options: { specs } });
        await until(() => lines.some((l) => l.includes('не та контрольная сумма')), 8000, 'отказ чужой модели');
        const root = path.join(dir, 'models', '_models');
        assert.ok(fs.existsSync(path.join(root, 'good.bin')), 'настоящая модель встала');
        assert.deepEqual(fs.readFileSync(path.join(root, 'good.bin')), good);
        assert.ok(!fs.existsSync(path.join(root, 'evil.bin')) && !fs.existsSync(path.join(root, 'evil.bin.part')), 'чужая модель не осталась');
        const goodHits = server.modelHits.filter((h) => h.name === 'good.bin');
        assert.ok(goodHits.length >= 2 && goodHits[0].from === 0 && goodHits[1].from > 0, `докачка с места: ${JSON.stringify(goodHits)}`);
        assert.equal(server.leases.length, 0, 'пока модели нет, кадров не берём');
    });

    test('сервер называет другую сумму модели, чем в коде: ждём, не качаем', async (t) => {
        const server = new FakeServer();
        const specs = [{ name: 'a.bin', sha256: sha256('a'), size: 1 }];
        server.models.set('a.bin', { bytes: Buffer.from('a') });
        const { lines } = await setup(t, { server, options: { specs } });
        server.hello.models = [{ name: 'a.bin', sha256: sha256('другая'), size: 1 }];
        await until(() => lines.some((l) => l.includes('другую модель')), 4000, 'отказ');
        assert.equal(server.modelHits.length, 0);
    });

    test('/models не на запись: понятная ошибка и ожидание, а не выход', async (t) => {
        const server = new FakeServer();
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-ro-'));
        // Вместо папки — файл: mkdir не выйдет даже у root
        const file = path.join(dir, 'file');
        fs.writeFileSync(file, '');
        const specs = [{ name: 'a.bin', sha256: sha256('a'), size: 1 }];
        const { helper, lines } = await setup(t, { server, settings: { modelsDir: path.join(file, 'models') }, options: { specs } });
        live.push(() => fs.rmSync(dir, { recursive: true, force: true }));
        await until(() => lines.filter((l) => l.includes('не доступна для записи')).length >= 2, 4000, 'ошибка дважды (ждёт и пробует снова)');
        let exited = false;
        helper.finished.then(() => { exited = true; });
        await sleep(100);
        assert.equal(exited, false);
        assert.ok(lines.some((l) => l.includes('-v mimikin-helper-models:/models')), 'подсказка про том');
    });

    test('/tmp не tmpfs: предупреждение в журнале и tmpfs: false в hello; tmpfs: true без предупреждения', async (t) => {
        const mounts = (type) => { const f = path.join(os.tmpdir(), `mounts-${crypto.randomBytes(3).toString('hex')}`); fs.writeFileSync(f, `overlay / overlay rw 0 0\nx ${os.tmpdir()} ${type} rw 0 0\n`); live.push(() => fs.rmSync(f, { force: true })); return f; };
        const a = await setup(t, { options: { mountsFile: mounts('ext4') } });
        await until(() => a.server.hellos.length >= 1, 3000, 'hello');
        assert.equal(a.server.hellos[0].tmpfs, false);
        assert.ok(a.lines.some((l) => l.includes('--tmpfs /tmp')));
        const b = await setup(t, { options: { mountsFile: mounts('tmpfs') } });
        await until(() => b.server.hellos.length >= 1, 3000, 'hello');
        assert.equal(b.server.hellos[0].tmpfs, true);
        assert.ok(!b.lines.some((l) => l.includes('--tmpfs')));
    });

    test('tmpfsOf: берёт самую длинную точку монтирования', async () => {
        const f = path.join(os.tmpdir(), `mounts-${crypto.randomBytes(3).toString('hex')}`);
        fs.writeFileSync(f, '/dev/sda1 / ext4 rw 0 0\ntmpfs /tmp tmpfs rw 0 0\n/dev/sdb /tmp/disk ext4 rw 0 0\ntmpfs /tmpx tmpfs rw 0 0\n');
        try {
            assert.equal(await tmpfsOf('/tmp/mimikin', f), true);
            assert.equal(await tmpfsOf('/tmp/disk/x', f), false);
            assert.equal(await tmpfsOf('/var/tmp', f), false);
            assert.equal(await tmpfsOf('/tmp', f), true);
            assert.equal(await tmpfsOf('/tmp', '/нет/такого'), null);
        } finally {
            fs.rmSync(f, { force: true });
        }
    });

    test('пустой адрес или неверный ключ: понятная строка и ошибка запуска', () => {
        const lines = [];
        assert.throws(() => start({ settings: { url: '', key: KEY.key }, log: (m) => lines.push(m) }), (e) => e.config);
        assert.throws(() => start({ settings: { url: 'http://x', key: 'mh1.нет' }, log: (m) => lines.push(m) }), (e) => e.config);
        assert.ok(lines[0].includes('MIMIKIN_URL') && lines[1].includes('MIMIKIN_HELPER'));
    });
});

// Выбор EP и число процессов — в одном месте (settings.js)
describe('настройки помощника', () => {
    const { fromEnv, cpuProcs, ORT_VERSION } = require('./settings.js');
    test('EP по умолчанию процессор; неверное значение — процессор', () => {
        assert.equal(fromEnv({}).ep, 'cpu');
        assert.equal(fromEnv({ MIMIKIN_HELPER_EP: 'CUDA' }).ep, 'cuda');
        assert.equal(fromEnv({ MIMIKIN_HELPER_EP: 'dml' }).ep, 'cpu');
        assert.match(ORT_VERSION, /^\d+\.\d+\.\d+$/);
    });
    test('процессов WD: ядра − 2, память, не больше 8, не меньше 1', () => {
        const GB = 1024 ** 3;
        assert.equal(cpuProcs(16, 32 * GB), 8);
        assert.equal(cpuProcs(8, 32 * GB), 6);
        assert.equal(cpuProcs(8, 4 * GB), 4);
        assert.equal(cpuProcs(2, 2 * GB), 1);
        assert.equal(cpuProcs(4, 1 * GB), 1);
    });
});

// Образ помощника (Dockerfile.helper) и проверка --check
describe('образ помощника', () => {
    const { ModelPool } = require('./procs.js');
    const { run: checkRun } = require('./check.js');
    const root = path.join(__dirname, '..', '..', '..');
    const quiet = { log() {}, onDevice() {} };
    // В контейнере dev смонтирована только папка api: Dockerfile.helper там не видно, эти две проверки идут в CI и на хосте
    const noDocker = !fs.existsSync(path.join(root, 'Dockerfile.helper')) && 'нет Dockerfile.helper рядом';

    test('с видеокартой WD и лица на CUDA, CLIP — только на процессоре; без неё — всё на процессоре', () => {
        const gpu = new ModelPool({ ...quiet, settings: { ep: 'cuda', procs: 0, modelsDir: '/m', idleMs: 1000 }, cores: 16, cpuProcs: 6 });
        const on = (op) => gpu.list.filter((p) => p.can.has(op)).map((p) => p.ep);
        assert.deepEqual(on('tags'), ['cuda']);
        assert.deepEqual(on('faces'), ['cuda']);
        assert.deepEqual(on('embed'), ['cpu', 'cpu']);
        const cpu = new ModelPool({ ...quiet, settings: { ep: 'cpu', procs: 0, modelsDir: '/m', idleMs: 1000 }, cores: 8, cpuProcs: 6 });
        assert.ok(cpu.list.every((p) => p.ep === 'cpu') && cpu.list.length === 6);
    });

    test('процесс моделей выключает TF32 сам, а не только образ', { skip: noDocker }, () => {
        const code = fs.readFileSync(path.join(__dirname, 'modelProcess.js'), 'utf8');
        assert.match(code, /process\.env\.NVIDIA_TF32_OVERRIDE = '0'/);
        assert.match(fs.readFileSync(path.join(root, 'Dockerfile.helper'), 'utf8'), /NVIDIA_TF32_OVERRIDE=0/);
    });

    test('--check: образ в порядке; CUDA-образ без библиотеки или с включённым TF32 — отказ', async () => {
        const lines = [];
        assert.equal(await checkRun({ env: {}, out: (l) => lines.push(l) }), true, lines.join('\n'));
        assert.ok(lines.some((l) => l.includes('образ в порядке')));
        const bad = [];
        // Здесь у onnxruntime-node (сервер) нет библиотеки CUDA, а TF32 не выключен
        assert.equal(await checkRun({ env: { MIMIKIN_HELPER_EP: 'cuda' }, out: (l) => bad.push(l) }), false);
        assert.ok(bad.some((l) => l.includes('TF32')), bad.join('\n'));
    });

    test('--check печатает CODE и ffmpeg целиком и склеивает пробу', async () => {
        const lines = [];
        assert.equal(await checkRun({ env: {}, out: (l) => lines.push(l) }), true, lines.join('\n'));
        const compose = require('../services/sceneCompose.js');
        const ff = await require('./main.js').ffmpegInfo();
        const line = lines.find((l) => l.includes('склейка: код'));
        assert.ok(line, lines.join('\n'));
        for (const part of [compose.CODE, ff.version, ff.swscale, ff.webp]) assert.ok(part && line.includes(part), `${part} нет в строке: ${line}`);
        assert.ok(lines.some((l) => l.includes('проба склейки: кадр и миниатюра в порядке')), lines.join('\n'));
    });

    // Dockerfile.helper копирует файлы по одному: забытый модуль — образ, который не запускается. Берём всё, что грузит помощник
    test('Dockerfile.helper кладёт в образ все модули помощника и ни одного лишнего источника', { skip: noDocker }, () => {
        const docker = fs.readFileSync(path.join(root, 'Dockerfile.helper'), 'utf8').replace(/\\\n/g, ' ');
        const copied = new Set();
        for (const m of docker.matchAll(/^COPY\s+(.+)$/gm)) {
            const parts = m[1].trim().split(/\s+/);
            if (parts[0].startsWith('--from=')) continue; // из этапа сборки (библиотеки CUDA), не из репозитория
            for (const src of parts.slice(0, -1)) {
                const full = path.join(root, src);
                if (src.endsWith('/')) for (const f of fs.readdirSync(full, { recursive: true })) copied.add(path.join(full, f));
                else copied.add(full);
            }
        }
        // modelProcess.js сюда не грузим (он сразу начинает работать): его модули — те же, что у main.js
        for (const f of ['./main.js', './settings.js', './check.js', '../services/galleryTags.js', '../services/galleryVision.js', '../services/galleryFaces.js', '../services/galleryModels.js', '../services/galleryWorker.js', '../services/sceneCompose.js']) require(path.join(__dirname, f));
        const own = (f) => f.startsWith(path.join(root, 'api', 'src')) && !/\.test\.js$|fakeChild/.test(f);
        for (const f of [...Object.keys(require.cache).filter(own), path.join(root, 'api/src/services/galleryWorkerThread.js'), path.join(root, 'api/src/helper/modelProcess.js')]) {
            assert.ok(copied.has(f), `${path.relative(root, f)} нужен помощнику, а Dockerfile.helper его не копирует`);
        }
        for (const f of copied) {
            assert.ok(!/gallery(Scenes|Text|Layers)|library|game/i.test(path.basename(f)), `${path.basename(f)} в образе помощника лишний`);
        }
    });

    // Образ помощника собирают у себя из исходников (docker build -f Dockerfile.helper .): всё, что он кладёт, должно лежать в репозитории
    test('Dockerfile.helper берёт только файлы, которые есть в репозитории', { skip: noDocker }, () => {
        const docker = fs.readFileSync(path.join(root, 'Dockerfile.helper'), 'utf8').replace(/\\\n/g, ' ');
        let n = 0;
        for (const m of docker.matchAll(/^COPY\s+(.+)$/gm)) {
            const parts = m[1].trim().split(/\s+/);
            if (parts[0].startsWith('--from=')) continue;
            for (const src of parts.slice(0, -1)) {
                n++;
                assert.ok(fs.existsSync(path.join(root, src)), `${src} кладётся в образ, а в репозитории его нет`);
            }
        }
        assert.ok(n > 5, 'файлы образа нашлись');
    });
});

// --- склейка кадров на помощнике (задание type 'frame': рецепт сервера, картинки слоёв в кэше, кадр и миниатюра — серверу) ---

// Шумная PNG: не сжимается, поэтому размер файла известен заранее (проверка пределов кэша)
function noisePng(w, h) {
    const crc = (b) => { const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(b)); return c; };
    const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); return Buffer.concat([len, body, crc(body)]); };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const row = 1 + w * 3;
    const raw = Buffer.alloc(row * h);
    for (let y = 0; y < h; y++) crypto.randomBytes(w * 3).copy(raw, y * row + 1);
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}

// Задание-рецепт, как его шлёт сервер: вход пустой, слои названы по sha256, а сами картинки идут блобами
function frameEntry(layers, { kinds = ['embeds', 'tags'], size = 320, cost = 1e6, crop = null, assumeHave = false } = {}) {
    const screen = { w: size, h: size };
    const thumb = sceneCompose.thumbSize(size, size);
    return {
        kinds, type: 'frame', bytes: Buffer.alloc(0), w: size, h: size, assumeHave,
        sources: layers.map((l) => l.src),
        compose: {
            screen, crop, thumb, max: Math.min(protocol.MAX_FRAME_BYTES, 4 * size * size + 64 * 1024), cost,
            layers: layers.map((l) => ({ s: sha256(l.src), x: l.x ?? 0, y: l.y ?? 0, zx: l.zx ?? 100, zy: l.zy ?? 100, op: l.op ?? 255, o: l.o ?? 0 })),
        },
    };
}

// Сервер со склейкой: hello отвечает compose { on: true }
function composeServer(compose = { on: true, maxBody: 17825800 }) {
    const server = new FakeServer();
    server.hello = { ...server.hello, kinds: ['embeds', 'tags', 'faces', 'compose'], compose };
    return server;
}

function tmpfsMounts() {
    const f = path.join(os.tmpdir(), `mounts-${crypto.randomBytes(3).toString('hex')}`);
    fs.writeFileSync(f, `overlay / overlay rw 0 0\nx ${os.tmpdir()} tmpfs rw 0 0\n`);
    live.push(() => fs.rmSync(f, { force: true }));
    return f;
}

// Помощник со склейкой (по умолчанию /tmp для него tmpfs)
const csetup = (t, args = {}) => setup(t, { ...args, settings: { compose: 2, ...args.settings }, options: { mountsFile: tmpfsMounts(), ...args.options } });

// Ожидаемые байты: тот же общий построитель и тот же ffmpeg, но запущенные здесь, из тех же картинок
async function expectedFrame(entry) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-want-'));
    live.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const r = entry.compose;
    const layers = r.layers.map((l) => ({ rel: l.s, x: l.x, y: l.y, zx: l.zx, zy: l.zy, op: l.op, o: l.o }));
    if (r.crop) layers[0].crop = r.crop;
    const g = sceneCompose.graph([{ thumb: true, layers }], r.screen);
    const inputs = g.keys.flatMap((sha, i) => { const f = path.join(dir, `${i}.src`); fs.writeFileSync(f, entry.sources.find((b) => sha256(b) === sha)); return ['-i', f]; });
    const files = g.outs.map((o) => path.join(dir, `${o.kind}.webp`));
    await new Promise((resolve, reject) => execFile('ffmpeg', sceneCompose.argv(inputs, g, files), (e, so, se) => (e ? reject(new Error(String(se))) : resolve())));
    return { thumb: fs.readFileSync(files[g.outs.findIndex((o) => o.kind === 'thumb')]), frame: fs.readFileSync(files[g.outs.findIndex((o) => o.kind === 'frame')]) };
}

function spillFile(bytes, ext = 'webp') {
    const f = path.join(os.tmpdir(), `helper-test-spill-${crypto.randomBytes(4).toString('hex')}.${ext}`);
    fs.writeFileSync(f, bytes);
    live.push(() => fs.rmSync(f, { force: true }));
    return f;
}

const allResults = (server) => server.results.flatMap((r) => r.results);

describe('склейка кадров на помощнике', () => {
    test('склейка: аренда из кадров без чисел закрыта загрузкой кадра — пустой части ответов нет', async (t) => {
        const server = composeServer();
        server.todo = [frameEntry([{ src: png(64, 64, 8) }], { kinds: [], size: 64 }), frameEntry([{ src: png(64, 64, 9) }], { kinds: [], size: 64 })];
        const { helper } = await csetup(t, { server, timing: { heartbeatMs: 5000 } });
        await until(() => server.frames.length === 2, 8000, 'два кадра');
        await until(() => helper.state().leases === 0, 3000, 'аренда закрыта');
        await sleep(100);
        assert.equal(server.results.length, 0, 'сервер уже закрыл аренду загрузкой, ответ на неё получил бы 410');
    });

    test('склейка: последний кадр без чисел кончился, пока ответы аренды в пути, а они не дошли, — ответы уходят снова', async (t) => {
        const server = composeServer();
        server.todo = [thumb(1), frameEntry([{ src: png(64, 64, 8) }], { kinds: [], size: 64 })];
        let letFrame;
        let letResults;
        server.frameGate = new Promise((ok) => { letFrame = ok; });
        server.resultsStatus = [{ withResults: true, status: 500, json: {}, wait: new Promise((ok) => { letResults = ok; }) }];
        const { helper } = await csetup(t, { server });
        const parts = () => server.results.filter((x) => x.results.length);
        await until(() => parts().length === 1, 15000, 'часть с ответом в пути');
        letFrame();
        await until(() => helper.state().stats.frames === 2, 15000, 'второй кадр кончился');
        letResults();
        await until(() => parts().length === 2, 15000, 'ответ отправлен снова');
        assert.deepEqual(parts()[1].results, parts()[0].results);
        await until(() => helper.state().leases === 0, 15000, 'аренда закрыта');
    });

    test('склейка: кэшу картинок не создать папку (места нет) — кадр получает ошибку, а аренда идёт дальше', async (t) => {
        const file = spillFile(Buffer.from('x'), 'txt');
        const bytes = png(16, 16, 1);
        assert.equal(await new SourceCache({ dir: path.join(file, 'cache'), limitBytes: 1e6 }).put(sha256(bytes), bytes), false);
    });

    test('склейка: кадр и миниатюра — те же байты, что у sceneCompose; сначала кадр, потом числа, и на своих файлах', async (t) => {
        const server = composeServer();
        const a = frameEntry([{ src: png(320, 320, 1) }, { src: png(160, 160, 2), x: 40, y: 30, op: 200 }], { kinds: ['embeds', 'tags'] });
        const b = frameEntry([{ src: png(320, 320, 3) }, { src: png(100, 100, 4), x: 10, y: 10, zx: 150, zy: 150 }], { kinds: ['faces'] });
        const c = frameEntry([{ src: png(320, 320, 5) }], { kinds: [] });
        server.todo = [a, b, c];
        const { lines } = await csetup(t, { server });
        await until(() => server.frames.length === 3 && allResults(server).length >= 2, 15000, 'три кадра и два ответа');
        await sleep(150);
        assert.ok(lines.includes('склейка кадров: включена'), lines.join('\n'));
        for (const [n, entry] of [a, b, c].entries()) {
            const got = server.frames.find((f) => f.n === n);
            const want = await expectedFrame(entry);
            assert.ok(got.frame.equals(want.frame), `кадр ${n}: байты как у sceneCompose`);
            assert.ok(got.thumb.equals(want.thumb), `миниатюра ${n}: байты как у sceneCompose`);
            assert.equal(sceneCompose.checkWebp(got.frame, { w: 320, h: 320, max: entry.compose.max }), '');
        }
        const byN = new Map(allResults(server).map((r) => [r.n, r]));
        assert.equal(byN.size, 2, 'ответ только у заданий с числами');
        assert.ok(!byN.has(2), 'кадр без чисел закрыт загрузкой: ответа по нему нет');
        for (const part of server.results) for (const r of part.results) assert.ok(part.order > server.frames.find((f) => f.n === r.n).order, `числа кадра ${r.n} позже его загрузки`);
        // Векторы и теги — на миниатюре (не на кадре), лица — на кадре
        const thumb = server.frames.find((f) => f.n === 0).thumb;
        const onThumb = protocol.encodeFloats(fakeEmbed(await vision.pixels(spillFile(thumb))));
        const onFrame = protocol.encodeFloats(fakeEmbed(await vision.pixels(spillFile(server.frames.find((f) => f.n === 0).frame))));
        assert.notEqual(onThumb, onFrame, 'проверка не пустая: на кадре числа были бы другие');
        assert.equal(byN.get(0).embeds, onThumb, 'вектор — на миниатюре');
        assert.equal(byN.get(0).tags, protocol.encodePairs(fakeTagRaw(await tags.pixels(spillFile(thumb))).kept), 'теги — на миниатюре');
        const want = await faces.frameRows(spillFile(server.frames.find((f) => f.n === 1).frame), 320, 320, { detector: fakeDetector, tags: fakeTags });
        assert.ok(want.rows.length >= 1);
        assert.deepEqual(byN.get(1).faces.map((x) => x.box), want.rows.map((x) => x.box), 'лица — на кадре');
    });

    test('склейка: кэш источников — предел вытесняет давние, закреплённые не трогает, чужой хеш не принимает, clear стирает', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-cache-'));
        live.push(() => fs.rmSync(dir, { recursive: true, force: true }));
        const cache = new SourceCache({ dir: path.join(dir, 'src'), limitBytes: 100 });
        const mk = (byte, n = 40) => { const b = Buffer.alloc(n, byte); return [sha256(b), b]; };
        const [A, a] = mk(1);
        const [B, b] = mk(2);
        const [C, c] = mk(3);
        const [D, d] = mk(4, 60);
        const [E, e] = mk(5);
        assert.equal(await cache.put(A, a), true);
        assert.equal(await cache.put(B, b), true);
        assert.equal(await cache.put(A, b), false, 'хеш не сошёлся с названным');
        assert.deepEqual(cache.have(10), [B, A], 'свежие первыми');
        assert.ok(cache.file(A), 'A обращались — теперь свежее B');
        assert.deepEqual(cache.have(10), [A, B]);
        await cache.put(C, c);
        assert.equal(cache.file(B), null, 'давнее B вытеснено, не A');
        assert.ok(cache.file(A) && cache.file(C));
        assert.ok(!fs.existsSync(cache.pathOf(B)), 'файл вытесненного удалён');
        // Закреплённое не трогаем даже ради нового; предел при этом мягкий
        cache.pin('request', [A]);
        await cache.put(D, d);
        assert.ok(cache.file(A), 'A закреплён');
        assert.equal(cache.file(C), null, 'незакреплённое C ушло');
        cache.pin('lease x', [D]);
        assert.equal(await cache.put(E, e), true, 'закреплено всё — кладём сверх предела, а не теряем нужное');
        assert.ok(cache.file(A) && cache.file(D) && cache.file(E));
        cache.unpin('request');
        cache.unpin('lease x');
        const [F, f] = mk(6, 10);
        await cache.put(F, f);
        assert.ok(cache.total <= 100, `после снятия закрепления снова в пределе: ${cache.total}`);
        assert.ok(cache.file(F));
        await cache.clear();
        assert.equal(fs.existsSync(path.join(dir, 'src')), false);
        assert.deepEqual(cache.have(10), []);
    });

    test('склейка: основа трёх кадров приходит один раз, названное в have не шлют снова; закреплённое вытеснение не берёт; нет источника — error source', async (t) => {
        const server = composeServer();
        const base = noisePng(300, 300);
        const own = (i) => frameEntry([{ src: base }, { src: noisePng(100, 100), x: i * 10, y: 5 }], { kinds: ['embeds'] });
        server.todo = [own(1), own(2), own(3)];
        // Кэш 1 МБ: основа 270 КБ, каждая своя картинка ещё ~30 КБ
        const { helper } = await csetup(t, { server, settings: { cacheMb: 1 } });
        await until(() => server.frames.length === 3 && allResults(server).length === 3, 15000, 'первые три кадра');
        const baseSha = sha256(base);
        assert.equal(server.blobLog.filter((b) => b.sha256 === baseSha).length, 1, 'основа одна на три кадра');
        // Вторая аренда: основа названа в have, целиком не приходит. Новые блобы (три по 270 КБ) не должны её вытеснить
        const heavy = [1, 2, 3].map(() => noisePng(300, 300));
        server.todo = [frameEntry([{ src: base }, { src: heavy[0] }, { src: heavy[1] }, { src: heavy[2] }], { kinds: ['embeds'] })];
        await until(() => server.frames.length === 4 && allResults(server).length === 4, 15000, 'четвёртый кадр');
        const withHave = server.leases.find((l) => l.have);
        assert.ok(withHave, 'в запросе аренды есть have');
        assert.ok(protocol.decodeHave(withHave.have).has(baseSha.slice(0, 16)), 'основа названа в have');
        assert.equal(server.blobLog.filter((b) => b.sha256 === baseSha).length, 1, 'основа так и пришла один раз');
        assert.ok(!allResults(server).some((r) => r.error), 'названное в have нашлось в кэше');
        assert.deepEqual(server.leases.at(-1).caps.compose.cacheMb, 1);
        // Сервер уверен, что картинка есть, а её нет (хеш назван, кэш забыл): ответ error source, склейки и загрузки нет
        const before = server.frames.length;
        server.todo = [frameEntry([{ src: noisePng(64, 64) }], { kinds: ['embeds'], assumeHave: true })];
        await until(() => allResults(server).length === 5, 8000, 'ответ по кадру без источника');
        assert.equal(allResults(server).at(-1).error, 'source');
        assert.equal(server.frames.length, before, 'кадр не загружали');
        assert.equal(helper.state().stats.composed, 4);
    });

    test('склейка: старый сервер (нет compose в hello) — видов compose нет; MIMIKIN_HELPER_COMPOSE=0 — нет caps', async (t) => {
        // Сервер без склейки: ответ hello прежний
        const old = new FakeServer();
        old.todo = [thumb(1)];
        const a = await csetup(t, { server: old });
        await until(() => allResults(old).length === 1, 8000, 'ответ');
        assert.ok(old.hellos[0].caps?.compose, 'помощник просит склейку');
        // Сервер мог обновиться уже после hello: caps шлём всегда, пока склейка возможна у нас, решает сервер. Старый их просто не читает
        assert.deepEqual(old.leases[0].kinds, ['embeds', 'tags', 'faces', 'compose']);
        assert.ok(old.leases.every((l) => l.caps?.compose && l.versions.compose), 'аренды с caps даже без compose в hello');
        assert.equal(a.lines.filter((l) => /склейка кадров/.test(l)).length, 1);
        assert.ok(a.lines.some((l) => /выключена: сервер её не знает/.test(l)), a.lines.join('\n'));
        // MIMIKIN_HELPER_COMPOSE=0: ни caps, ни arch ни в hello, ни в аренде, даже если сервер умеет склейку
        const server = composeServer();
        server.todo = [thumb(2)];
        const b = await csetup(t, { server, settings: { compose: 0 } });
        await until(() => allResults(server).length === 1, 8000, 'ответ');
        assert.ok(!('caps' in server.hellos[0]) && !('arch' in server.hellos[0]));
        assert.ok(server.leases.every((l) => !l.caps && !l.kinds.includes('compose') && !l.versions.compose));
        assert.ok(b.lines.some((l) => /выключена: отключена \(MIMIKIN_HELPER_COMPOSE=0\)/.test(l)), b.lines.join('\n'));
        // Настройки из окружения
        const { fromEnv, composeSlots } = require('./settings.js');
        assert.equal(fromEnv({ MIMIKIN_HELPER_COMPOSE: '0' }).compose, 0);
        assert.equal(fromEnv({ MIMIKIN_HELPER_COMPOSE: '3' }).compose, 3);
        assert.equal(fromEnv({ MIMIKIN_HELPER_CACHE_MB: '64' }).cacheMb, 64);
        assert.equal(composeSlots('cuda', 16, 2), 6);
        assert.equal(composeSlots('cpu', 16, 2), 4);
        assert.equal(composeSlots('cpu', 2, 1), 1);
        assert.equal(composeSlots('cuda', 4, 2), 1);
    });

    // Одна загрузка кадра с заданными ответами сервера
    async function uploadRun(t, { script, compose, timing = {}, wait = 'result' }) {
        const server = composeServer(compose);
        server.frameStatus = script;
        server.todo = [frameEntry([{ src: png(64, 64, 7) }], { kinds: ['embeds'], size: 64 })];
        const run = await csetup(t, { server, timing: { uploadRetryMs: [30, 60, 120], ratePauseMs: 40, rateMaxMs: 400, ...timing } });
        if (wait === 'result') await until(() => allResults(server).length >= 1, 8000, 'ответ по кадру');
        return { server, ...run };
    }

    test('склейка: ответы на загрузку — 400 и 507 без повторов и error compose, подписанный 429 — растущая пауза, неподписанный 413 без повторов, большое тело не уходит', async (t) => {
        for (const status of [400, 507]) {
            const { server, lines } = await uploadRun(t, { script: [{ status, json: { reason: status === 400 ? 'bad-frame' : 'disk-full', what: 'size' } }] });
            assert.equal(server.frameTries.length, 1, `${status}: одна попытка`);
            assert.equal(allResults(server)[0].error, 'compose');
            assert.equal(lines.filter((l) => new RegExp(`HTTP ${status}`).test(l)).length, 1, `${status}: одна строка в журнале`);
            assert.ok(!lines.some((l) => /\/tmp|mimikin-helper|helper-test/.test(l)), 'в журнале нет путей');
        }
        // Подписанный 500 write (сервер не смог записать файл): повтор ничего не изменит
        const wr = await uploadRun(t, { script: [{ status: 500, json: { reason: 'write' } }] });
        assert.equal(wr.server.frameTries.length, 1);
        assert.equal(allResults(wr.server)[0].error, 'compose');
        // Неподписанный 413 (прокси): повтор ничего не изменит
        const big = await uploadRun(t, { script: [{ status: 413, json: { reason: 'too-big' }, unsigned: true }] });
        assert.equal(big.server.frameTries.length, 1);
        assert.equal(allResults(big.server)[0].error, 'compose');
        // Подписанный 429: пауза растёт, кадр в конце принят, числа посчитаны
        const rate = await uploadRun(t, { script: [{ status: 429, json: { reason: 'rate' } }, { status: 429, json: { reason: 'rate' } }] });
        const at = rate.server.frameTries.map((x) => x.at);
        assert.equal(at.length, 3);
        assert.ok(at[1] - at[0] >= 35 && at[2] - at[1] >= 75, `паузы ${at[1] - at[0]}, ${at[2] - at[1]}`);
        assert.equal(rate.server.frames.length, 1);
        assert.ok(allResults(rate.server)[0].embeds, 'числа посчитаны');
        // Обрыв и 5xx без подписи: повторы по очереди пауз, потом принято
        const flaky = await uploadRun(t, { script: [{ status: 503, unsigned: true }, { status: 503, unsigned: true }] });
        const fa = flaky.server.frameTries.map((x) => x.at);
        assert.equal(fa.length, 3);
        assert.ok(fa[1] - fa[0] >= 25 && fa[2] - fa[1] >= 55, `повторы ${fa[1] - fa[0]}, ${fa[2] - fa[1]}`);
        assert.equal(flaky.server.frames.length, 1);
        // Тело больше maxBody из hello не отправляется вовсе
        const tight = await uploadRun(t, { script: [], compose: { on: true, maxBody: 50 } });
        assert.equal(tight.server.frameTries.length, 0);
        assert.equal(allResults(tight.server)[0].error, 'compose');
    });

    test('склейка: 410 — аренда брошена; 409 compose-off — склейка выключена до нового hello, дальше только модели', async (t) => {
        const gone = await uploadRun(t, { script: [{ status: 410, json: { reason: 'lease-unknown' } }], wait: 'none' });
        await until(() => gone.lines.some((l) => /аренда закрыта сервером \(410\)/.test(l)), 5000, 'запись про 410');
        gone.server.todo = [thumb(3)];
        await until(() => allResults(gone.server).length >= 1, 8000, 'работа продолжается');
        assert.equal(gone.server.frameTries.length, 1, 'повторов нет');
        assert.ok(!allResults(gone.server).some((r) => r.error), 'по брошенному кадру ответа нет');

        const off = await uploadRun(t, { script: [{ status: 409, json: { reason: 'compose-off' } }], wait: 'none' });
        await until(() => off.lines.some((l) => /выключил склейку/.test(l)), 5000, 'запись про compose-off');
        const n = off.server.leases.length;
        await until(() => off.server.leases.length > n + 1, 5000, 'следующие аренды');
        const last = off.server.leases.at(-1);
        assert.ok(last.caps?.compose, 'caps идут и после compose-off: ворота у сервера, а не у помощника');
        assert.equal(off.server.frameTries.length, 1);
        assert.equal(off.lines.filter((l) => /выключил склейку/.test(l)).length, 1);
        assert.equal(off.server.hellos.length, 1, 'нового hello не было');
    });

    test('склейка: тело аренды идёт медленно — доходит; 20 с (здесь 0,2 с) без байтов — обрыв и новая аренда', async (t) => {
        // Тело дольше, чем срок простоя, но байты идут: аренда доходит
        const slow = composeServer();
        slow.slowBody = { chunk: 4000, gap: 40 };
        slow.todo = [frameEntry([{ src: noisePng(100, 100) }], { kinds: ['embeds'], size: 64 })];
        await csetup(t, { server: slow, timing: { bodyIdleMs: 200 } });
        await until(() => allResults(slow).length === 1, 8000, 'медленная аренда дошла');
        assert.ok(slow.frames.length === 1);

        // Замолчал на середине: помощник обрывает по простою, а не ждёт общий срок (15 с)
        const stall = composeServer();
        stall.stallBody = 1;
        stall.slowBody = { chunk: 4000, gap: 5 };
        stall.todo = [frameEntry([{ src: noisePng(100, 100) }], { kinds: ['embeds'], size: 64 })];
        const { lines } = await csetup(t, { server: stall, timing: { bodyIdleMs: 200 } });
        await until(() => lines.some((l) => /аренда не получена: сервер молчит/.test(l)), 3000, 'обрыв по простою');
        stall.todo = [thumb(4)];
        await until(() => allResults(stall).length === 1, 8000, 'следующая аренда');
    });

    test('склейка: два тяжёлых кадра (по cost) не склеиваются одновременно, лёгкие — идут вместе', async (t) => {
        const run = async (cost) => {
            const server = composeServer();
            server.todo = [1, 2, 3].map((i) => frameEntry([{ src: png(64, 64, i) }], { kinds: ['embeds'], size: 64, cost }));
            let now = 0, peak = 0;
            const slowCompose = async (job, o) => { now++; peak = Math.max(peak, now); try { await sleep(120); return await composeJob(job, o); } finally { now--; } };
            // Бюджет ffmpeg 100 МБ: кадр с оценкой 60 МБ — тяжёлый (двое в бюджет не влезают)
            await csetup(t, { server, settings: { compose: 3, composeMemMb: 100 }, options: { composeJob: slowCompose } });
            await until(() => allResults(server).length === 3, 10000, 'три кадра');
            return peak;
        };
        assert.equal(await run(60 * 1024 * 1024), 1, 'тяжёлые — по одному');
        assert.ok(await run(1024 * 1024) >= 2, 'лёгкие — вместе');
    });

    test('склейка: аренду закрыл сервер (410 на ответ), пока другие кадры ждали моделей, — его файлы кадра и миниатюры стёрты сразу', async (t) => {
        const server = composeServer();
        server.resultsStatus = [{ status: 410, json: { reason: 'lease-unknown' }, withResults: true }];
        server.todo = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => frameEntry([{ src: noisePng(64, 64) }], { kinds: ['embeds'], size: 64 + i }));
        server.leaseCap = 8;
        const { dir, lines } = await csetup(t, { server, delay: 700, settings: { compose: 4 } });
        await until(() => lines.some((l) => /аренда закрыта сервером \(410\)/.test(l)), 10000, 'аренда закрыта');
        assert.ok(server.results.some((r) => r.results.length > 0), '410 пришёл на часть с кадрами, а не на пустой пульс');
        // Кадры, что ждали моделей, стираются при закрытии, а те, что ещё склеивались, — как склейка кончится (под нагрузкой это не 0,2 с).
        // Ошибка — когда файлы остаются навсегда
        const left = () => fs.readdirSync(path.join(dir, 'tmp', 'mimikin-helper'), { recursive: true }).filter((f) => /\.webp$/.test(f));
        await until(() => left().length === 0, 5000, 'файлов кадров не осталось');
    });

    test('склейка: после stop нет ни временных файлов, ни кэша; в журнале нет путей, в том числе при сбое ffmpeg', async (t) => {
        const server = composeServer();
        const bad = frameEntry([{ src: Buffer.from('это не картинка, ffmpeg её не разберёт '.repeat(20)) }], { kinds: ['embeds'], size: 64 });
        server.todo = [frameEntry([{ src: noisePng(64, 64) }], { kinds: ['embeds'], size: 64 }), bad];
        const { helper, lines, dir } = await csetup(t, { server });
        await until(() => allResults(server).length === 2, 10000, 'оба ответа');
        const cacheDir = path.join(dir, 'tmp', 'mimikin-helper', 'src');
        assert.ok(fs.readdirSync(cacheDir).length >= 1, 'картинки лежат в кэше');
        assert.deepEqual(allResults(server).map((r) => r.error || 'ok').sort(), ['compose', 'ok']);
        assert.ok(lines.some((l) => /ffmpeg не склеил кадр/.test(l)), lines.join('\n'));
        await helper.stop();
        assert.equal(fs.existsSync(path.join(dir, 'tmp', 'mimikin-helper')), false, 'временная папка стёрта целиком');
        assert.ok(!lines.some((l) => /mimikin-helper|helper-test|\.src|\/tmp|\.webp/.test(l)), lines.join('\n'));
    });
});

// Остановка помощника: кадр, который был в пути, следующим шагом звал модель — и процесс моделей поднимался заново уже после
// остановки (тест «SIGTERM (stop)» изредка видел живой процесс). Остановленный процесс больше не запускается
test('процесс моделей после остановки не поднимается снова: кадр в пути получает ошибку model', async () => {
    const { ModelPool } = require('./procs.js');
    const pool = new ModelPool({ log() {}, onDevice() {}, settings: { ep: 'cpu', procs: 1, modelsDir: os.tmpdir(), idleMs: 60000 }, cores: 4, cpuProcs: 1,
        childFile: path.join(__dirname, 'helper.fakeChild.js'), restartMs: 0 });
    const p = pool.list[0];
    await p.ensure();
    assert.ok(p.child, 'процесс запущен');
    await pool.stop();
    assert.equal(p.child, null);
    await assert.rejects(p.ensure(), (e) => e.kind === 'model');
    await assert.rejects(p.call('embed', {}), (e) => e.kind === 'model');
    assert.equal(p.child, null, 'новый процесс не запущен');
});

// Запуск без «готов» (видеокарта зависла) и несозданный процесс: кадр получает ошибку model, а не ждёт вечно, — и следующий запускает его снова
test('процесс моделей не сказал «готов» или не создался — кадр получает ошибку model, следующий запускает процесс снова', async (t) => {
    const { ModelPool } = require('./procs.js');
    const file = path.join(os.tmpdir(), `helper-hang-${crypto.randomBytes(4).toString('hex')}.js`);
    fs.writeFileSync(file, 'setInterval(() => {}, 1000);');
    const { execPath } = process;
    const lines = [];
    const pool = new ModelPool({ log: (m) => lines.push(m), onDevice() {}, settings: { ep: 'cpu', procs: 1, modelsDir: os.tmpdir(), idleMs: 60000 }, cores: 4, cpuProcs: 1,
        childFile: file, restartMs: 0, jobMs: 200 });
    t.after(async () => { process.execPath = execPath; await pool.stop(); fs.rmSync(file, { force: true }); });
    const p = pool.list[0];
    const ends = async (job, what) => {
        let error = null;
        job.catch((e) => { error = e; });
        await until(() => error, 20000, what);
        assert.equal(error.kind, 'model');
        assert.deepEqual([p.child, p.starting], [null, null]);
    };
    await ends(p.call('embed', {}), 'ошибка у зависшего запуска');
    assert.ok(lines.some((l) => l.includes('не запустился за')), lines.join('\n'));
    process.execPath = path.join(os.tmpdir(), 'нет-такого-файла');
    await ends(p.call('embed', {}), 'ошибка у несозданного процесса');
    process.execPath = execPath;
    p.file = path.join(__dirname, 'helper.fakeChild.js');
    p.jobMs = 60000;
    await p.ensure();
    assert.ok(p.child, 'процесс поднялся');
});
