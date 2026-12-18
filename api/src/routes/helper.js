const express = require('express');
const path = require('path');
const helpersService = require('../services/helpers.js');
const P = require('../helper/protocol.js');

// Помощник разбора картинок (services/helpers.js): другой компьютер забирает кадры, считает на них модели и возвращает ответы.
// Маршруты /api/helper стоят до requireAuth, как /api/relay: куки у помощника нет, он входит по ключу — но не «ключом по
// сети», а подписью. Каждый запрос и ответ подписан HMAC (helper/protocol.js); ключ открывает только эти маршруты, а общий
// вход заголовков помощника не понимает.
//
// Кадры выдаёт и ответы принимает доска работ (services/pictureWork.js, gallery.work): lease(id, { max, kinds, waitMs, signal }),
// results(id, lease, { results, took }), giveBack(id, lease), touch(id, { name, gpu, kinds }), dropHelper(id). Её ошибки —
// WorkError с status (410 аренды нет, 404 чужая, 429 много аренд) и reason. Принятые ответы доска объявляет событием
// 'accepted' { helper, rows: [{ game, key, kinds }] } — отсюда строки helper_work (у склеенных кадров kinds 8); composeGate(id, caps, own) —
// склейка кадров у помощника включена или нет; frameUpload(id, lease, n, { frame, thumb }) — кадр от помощника. Эти маршруты разбирают провод (подпись,
// base64, размеры, пределы) и передают доске числа в форме tags.tagRaw, vision.embedOf и faces.frameRows
const LEASE_KEEP_MS = 10 * 60 * 1000;
const BAD_MAX = 20;
const BAD_MS = 15 * 60 * 1000;
const PER_MINUTE = 600;
// Кадры склейки — своя частота: помощник со склейкой шлёт их сотни в минуту, и общий предел им тесен, а прочим запросам не мешают
const FRAMES_PER_MINUTE = 1200;
// Тишина посреди тела кадра, после которой соединение рвём (router.frameIdleMs — для тестов)
const FRAME_IDLE_MS = 30 * 1000;
const KINDS = ['embeds', 'tags', 'faces'];
// Кадр: POST /lease/<аренда>/frame/<n>. Подпись по заявленному sha256 проверяется до чтения тела (оно до 17 МБ)
const FRAME_ROUTE = /^\/lease\/([0-9a-f]{4,64})\/frame\/(\d{1,6})$/;

// Домашняя сеть — только дополнительная проверка: защищает подпись. Пускаем 10/8, 172.16/12, 192.168/16, 100.64/10
// (Tailscale, NetBird), петлю, fc00::/7 и fe80::/10
function isHomeAddress(raw) {
    let ip = String(raw || '').replace(/%.*$/, '').toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
    if (mapped) ip = mapped[1];
    const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
    if (v4) {
        const [a, b] = [Number(v4[1]), Number(v4[2])];
        return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
    }
    if (ip === '::1') return true;
    const head = parseInt(ip.split(':')[0] || '0', 16);
    return (head & 0xfe00) === 0xfc00 || (head & 0xffc0) === 0xfe80;
}

// Адрес посетителя. TRUST_PROXY=true Express читает как «верить любому»: req.ip — самый левый адрес X-Forwarded-For, а его пишет
// сам посетитель («192.168.1.5» делал бы запрос домашним). Тогда берём самый правый: его добавил ближайший прокси. При числе
// прокси («1») и списке адресов Express считает сам — req.ip уже верный
const clientIp = (req) => {
    if (req.app.get('trust proxy') !== true) return req.ip;
    const last = String(req.get('x-forwarded-for') || '').split(',').pop().trim();
    return last || req.ip;
};

// За обратным прокси req.ip — адрес самого прокси, и он «домашний». Есть X-Forwarded-For, а TRUST_PROXY не задан — запрос
// считаем внешним
const fromHome = (req) => !(req.get('x-forwarded-for') && !req.app.get('trust proxy')) && isHomeAddress(clientIp(req));

// ffmpeg самого сервера (тот же разбор, что у помощника в hello); один раз за жизнь процесса
let own = null;
const ownFfmpeg = () => (own = own || require('../helper/main.js').ffmpegInfo());
const sameFfmpeg = (a, b) => !!a && !!b && !!b.version && ['version', 'swscale', 'webp'].every((k) => String(a[k] || '') === String(b[k] || ''));

const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

function createHelperRouter({
    store = helpersService, work = null, modelsDir = '', now = () => Date.now(), tags = require('../services/galleryTags.js'),
    vision = require('../services/galleryVision.js'), faces = require('../services/galleryFaces.js'),
    analysis = () => require('../services/galleryModels.js').analysisOn(), home = fromHome, ffmpegOwn = ownFfmpeg,
} = {}) {
    const router = express.Router();
    const { FFMPEG_ONE } = require('../services/galleryModels.js');
    const leases = new Map();   // аренда → { helper, jobs: Map(n → { kinds, type, w, h }), deadline }: чьи они и какого размера кадры
    const nonces = new Map();   // «ключ:nonce» → когда пришёл (порядок вставки = порядок времени)
    const bad = new Map();      // адрес → времена неверных запросов
    const rates = new Map();    // ключ → { start, n }
    let frameBytes = 0;         // сколько байт тел кадров прочитано (для тестов: неверная подпись тело не читает)

    // Кто какой кадр посчитал — в helper_work, пачкой на часть ответов
    work?.on?.('accepted', ({ helper, rows }) => { store.recordWork(helper, rows).catch((e) => console.warn('[Помощник]', e.message)); });
    // Склейка кадров у помощника выключена (3 кадра из 20 не сошлись): в «Настройках» — причина; модели у него идут
    work?.on?.('compose', ({ helper, on, reason }) => store.markCompose?.(helper, { on, reason }));
    // Контрольные кадры моделей не сошлись (3 из 20): помощник на паузе, в «Настройках» — «Ответы не сходятся»
    work?.on?.('mismatch', (helper) => {
        console.warn('[Помощник] ответы не сходятся с контрольными кадрами, пауза');
        store.markMismatch(helper).catch((e) => console.warn('[Помощник]', e.message));
    });

    // ffmpeg самого сервера для ворот склейки и сверки: один разбор на процесс, ошибка — null
    const ownInfo = () => Promise.resolve().then(ffmpegOwn).catch(() => null);
    // caps помощника: в hello ffmpeg и arch рядом с caps, в аренде — внутри caps
    const capsOf = (b) => (b.caps && typeof b.caps === 'object' ? { compose: b.caps.compose, ffmpeg: b.caps.ffmpeg || b.ffmpeg, arch: b.caps.arch || b.arch } : {});
    // Ворота склейки (pictureWork.composeGate) и состояние для «Настроек»; ffmpegOther для модельных сверок — из тех же caps
    const gateOf = async (id, b) => {
        const caps = capsOf(b);
        const own = caps.compose || caps.ffmpeg ? await ownInfo() : null;
        const gate = work?.composeGate?.(id, caps, own) ?? null;
        // Без caps (помощник перезапустили без склейки, старый образ) — null: в «Настройках» не висит прежнее «склеивает сам»
        store.markCompose?.(id, gate);
        if (caps.ffmpeg) work?.touch?.(id, { ffmpegOther: !sameFfmpeg(caps.ffmpeg, own) });
        return gate;
    };

    const current = () => ({ ...P.versionsOf({ tags, vision, faces }), prepCode: P.prepCode({ tags, vision, faces, ffmpegOne: FFMPEG_ONE }) });
    const modelList = () => [...Object.values(tags.FILES), vision.MODEL, ...Object.values(faces.FILES)].map(({ name, sha256, size }) => ({ name, sha256, size }));

    const badNow = (ip) => {
        const t = now();
        const list = (bad.get(ip) || []).filter((x) => t - x < BAD_MS);
        bad.set(ip, list);
        return list;
    };
    const fail = (req, res) => {
        badNow(clientIp(req)).push(now());
        res.status(401).json({ error: 'Нужен ключ помощника', reason: 'auth' });
    };

    // Ответ с подписью: тело — ровно та строка, что подписана, и nonce запроса внутри подписи
    const send = (req, res, status, obj) => {
        const body = status === 204 ? '' : JSON.stringify(obj);
        const time = String(now());
        res.status(status).set({ 'X-Mimikin-Time': time, 'X-Mimikin-Sign': P.signResponse(req.helper.secretPlain, { nonce: req.helperNonce, time, status, body }) });
        if (status === 204) return res.end();
        return res.type('application/json').send(body);
    };

    // Вход: домашняя сеть, предел неверных, подпись, часы, повтор, предел помощника. Всё, что не сошлось, — 401 без подробностей
    // Домашняя сеть и предел неверных — до разбора тела: внешний клиент не заставит сервер читать по 2 МБ (/helper/ вне apiLimiter).
    // Чужой адрес идёт в счёт неверных, как и неверная подпись
    router.use(async (req, res, next) => {
        try {
            if (badNow(clientIp(req)).length >= BAD_MAX) return res.status(429).json({ error: 'Слишком много неверных запросов', reason: 'too-many' });
            if (!home(req)) {
                // Не из домашней сети пускает только галочка у ключа и только https: подпись защищает запросы, но тело ответов с
                // миниатюрами по открытому http видел бы любой на пути. req.secure верит X-Forwarded-Proto лишь при TRUST_PROXY
                if (!(await store.outsideOk(req.get(P.HEADERS.helper)))) {
                    badNow(clientIp(req)).push(now());
                    return res.status(403).json({ error: 'Помощник — только из домашней сети', reason: 'not-private' });
                }
                if (!req.secure) return res.status(403).json({ error: 'Из чужой сети — только по https', reason: 'need-https' });
            }
            next();
        } catch (e) {
            next(e);
        }
    });
    // Тело кадра не читаем, пока не проверена подпись (по заявленному sha256 в заголовке): остальным маршрутам — прежний предел 2 МБ
    const isFrame = (req) => req.method === 'POST' && FRAME_ROUTE.test(req.path);
    const rawBody = express.raw({ type: () => true, limit: P.MAX_BODY });
    router.use((req, res, next) => (isFrame(req) ? next() : rawBody(req, res, next)));
    router.use(async (req, res, next) => {
        try {
            const frame = isFrame(req);
            // Ответ без чтения тела: соединение закрываем, иначе недочитанные 17 МБ пришлось бы вычитывать
            if (frame) res.set('Connection', 'close');
            const [id, time, nonce, sign] = [P.HEADERS.helper, P.HEADERS.time, P.HEADERS.nonce, P.HEADERS.sign].map((h) => String(req.get(h) || ''));
            if (!/^\d{10,16}$/.test(time) || !/^[A-Za-z0-9_-]{8,64}$/.test(nonce) || !sign) return fail(req, res);
            const bodySha = frame ? String(req.get('x-mimikin-body-sha256') || '').toLowerCase() : null;
            if (frame && !/^[0-9a-f]{64}$/.test(bodySha)) return fail(req, res);
            const row = await store.find(id);
            req.rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
            if (!row || !P.same(sign, P.signRequest(row.secretPlain, { method: req.method, path: req.originalUrl, time, nonce, ...(frame ? { bodySha256: bodySha } : { body: req.rawBody }) }))) return fail(req, res);
            req.bodySha = bodySha;
            req.helper = row;
            req.helperNonce = nonce;
            // Подпись верна, время нет (часы после сна): подписанный ответ с временем сервера, в предел неверных не идёт
            if (Math.abs(now() - Number(time)) > P.CLOCK_MS) return send(req, res, 401, { error: 'Часы помощника расходятся с сервером', reason: 'clock', now: now() });
            const t = now();
            for (const [k, at] of nonces) { if (t - at < P.NONCE_MS) break; nonces.delete(k); }
            if (nonces.has(`${id}:${nonce}`)) return fail(req, res);
            nonces.set(`${id}:${nonce}`, t);
            // Предел частоты — подписанным ответом: подпись к этому месту уже проверена, помощник видит 429 и не принимает его за обрыв
            const rateKey = frame ? `${id}:f` : id;
            const r = rates.get(rateKey);
            if (!r || t - r.start >= 60000) rates.set(rateKey, { start: t, n: 1 });
            else if (++r.n > (frame ? FRAMES_PER_MINUTE : PER_MINUTE)) return send(req, res, 429, { error: 'Слишком много запросов', reason: 'rate' });
            await store.touch(id, { ip: clientIp(req) }, t);
            // Дальше тело читает сам маршрут кадра: прочитанное соединение можно держать открытым
            if (frame) res.removeHeader('Connection');
            next();
        } catch (e) {
            next(e);
        }
    });

    const parse = (req) => {
        try {
            const o = JSON.parse(req.rawBody.toString('utf8') || '{}');
            return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
        } catch { return null; }
    };
    const wrap = (fn) => async (req, res, next) => {
        try { await fn(req, res); } catch (e) { next(e); }
    };
    const stale = (req, res) => send(req, res, 409, { reason: 'helper-old', update: updateOf(req.helper) });
    const updateOf = (row) => {
        const { image, update } = helpersService.commandOf({ kind: row.kind, key: '', address: '' });
        return { image, command: update, hint: 'new-command' };
    };

    router.post('/hello', wrap(async (req, res) => {
        const b = parse(req);
        if (!b) return send(req, res, 400, { error: 'Нужен JSON', reason: 'bad-body' });
        const info = {
            device: String(b.device || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 120), app: String(b.app || '').slice(0, 40), tmpfs: b.tmpfs !== false,
        };
        await store.touch(req.helper.id, { ip: clientIp(req), info, skew: Number.isFinite(b.clock) ? Math.round(b.clock) : null }, now());
        const mine = current();
        if (isInt(b.protocol, 0, 1e6) && b.protocol > P.HELPER_PROTOCOL) return send(req, res, 409, { reason: 'server-old' });
        if (b.protocol !== P.HELPER_PROTOCOL || !sameVersions(b, mine)) {
            store.markOld(req.helper.id, true);
            return stale(req, res);
        }
        store.markOld(req.helper.id, false);
        if (req.helper.paused) return send(req, res, 423, { reason: 'paused' });
        if (!analysis()) return send(req, res, 423, { reason: 'analysis-off' });
        // Другой ffmpeg у помощника — на старте ему достаётся больше контрольных кадров (helperCheck.js)
        const ffmpegOther = !sameFfmpeg(b.ffmpeg, await Promise.resolve().then(ffmpegOwn).catch(() => null));
        work?.touch?.(req.helper.id, { name: req.helper.name, gpu: req.helper.kind === 'gpu', kinds: KINDS, ffmpegOther, compose: false });
        // Склейка кадров: только если помощник прислал caps.compose. Без них ответ побайтно прежний
        const gate = await gateOf(req.helper.id, b);
        const kinds = gate?.on ? [...KINDS, 'compose'] : KINDS;
        return send(req, res, 200, {
            name: req.helper.name, kinds, lease: { max: P.MAX_LEASE, ttl: 30000 }, models: modelList(), now: now(),
            ...(gate ? { compose: gate.on ? { on: true, maxBody: P.MAX_FRAME_BYTES + P.MAX_THUMB_BYTES + 8 } : { on: false, reason: gate.reason } } : {}),
        });
    }));
    const sameVersions = (b, mine) => b.models && b.models.tags === mine.tags && b.models.embed === mine.embed && b.models.faces === mine.faces && b.prepCode === mine.prepCode;

    router.post('/lease', wrap(async (req, res) => {
        const b = parse(req);
        if (!b) return send(req, res, 400, { error: 'Нужен JSON', reason: 'bad-body' });
        if (req.helper.paused) return send(req, res, 423, { reason: 'paused' });
        if (!analysis()) return send(req, res, 423, { reason: 'analysis-off' });
        // Версии — и в lease: помощник со старой подготовкой кадры не берёт, иначе его работу сервер всё равно отвергнет
        if (!sameVersions({ models: b.versions, prepCode: b.versions?.prepCode }, current())) {
            store.markOld(req.helper.id, true);
            return stale(req, res);
        }
        const max = isInt(b.max, 1, P.MAX_LEASE) ? b.max : 1;
        // Склейку решаем в каждой аренде (gateOf): после перезапуска сервера hello не повторяется. 'compose' в видах — только разрешённому
        const gate = await gateOf(req.helper.id, b);
        const allowed = gate?.on ? [...KINDS, 'compose'] : KINDS;
        const kinds = Array.isArray(b.kinds) ? allowed.filter((k) => b.kinds.includes(k)) : allowed;
        const have = gate?.on ? P.decodeHave(b.have) || new Set() : null;
        const waitMs = isInt(b.waitMs, 0, P.MAX_WAIT_MS) ? b.waitMs : 0;
        // Помощник оборвал запрос — доска не должна ждать кадры для него
        const abort = new AbortController();
        res.on('close', () => { if (!res.writableEnded) abort.abort(); });
        if (!work) return send(req, res, 204);
        let got;
        try { got = await work.lease(req.helper.id, { max, kinds, waitMs, signal: abort.signal, have }); } catch (e) {
            if (e.status && e.reason) return send(req, res, e.status, { reason: e.reason });
            throw e;
        }
        if (!got || !got.jobs?.length) return send(req, res, 204);
        // Пока шёл запрос, ключ могли отозвать или поставить на паузу: кадры (у лиц — целые картинки) отозванному не отдаём
        const fresh = await store.find(req.helper.id);
        if (!fresh || fresh.paused) {
            work.dropHelper?.(req.helper.id);
            return send(req, res, fresh ? 423 : 401, fresh ? { reason: 'paused' } : { error: 'Ключ отозван', reason: 'revoked' });
        }

        const meta = got.jobs.map(({ n, kinds: k, type, size, sha256, w, h, compose }) => ({ n, kinds: k, type, size, sha256, w, h, ...(compose ? { compose } : {}) }));
        const blobs = got.blobs || [];
        const t = now();
        for (const [k, r] of leases) if (t > r.deadline + LEASE_KEEP_MS) leases.delete(k);
        leases.set(got.id, {
            helper: req.helper.id, deadline: t + got.ttl,
            jobs: new Map(got.jobs.map((j) => [j.n, { kinds: j.kinds, type: j.type, w: j.w, h: j.h, ...(j.compose ? { compose: { max: j.compose.max } } : {}) }])),
        });

        // Шапку подписываем (в ней sha256 каждого входа и каждой картинки слоёв), сами входы идут за ней по порядку: помощник сверяет их
        // по шапке. Картинки слоёв — после входов, по порядку head.blobs; без склейки их нет, и тело прежнее
        const head = JSON.stringify({ lease: got.id, ttl: got.ttl, jobs: meta, ...(blobs.length ? { blobs: blobs.map(({ sha256, size }) => ({ sha256, size })) } : {}) });
        const time = String(t);
        const frame = (buf) => { const len = Buffer.alloc(4); len.writeUInt32LE(buf.length); return [len, buf]; };
        const chunks = [...frame(Buffer.from(head)), ...got.jobs.flatMap((j) => frame(j.data)), ...blobs.flatMap((b) => frame(b.data))];
        res.status(200).set({
            'Content-Type': 'application/octet-stream', 'Content-Length': chunks.reduce((a, c) => a + c.length, 0), 'X-Mimikin-Time': time,
            'X-Mimikin-Sign': P.signResponse(req.helper.secretPlain, { nonce: req.helperNonce, time, status: 200, body: head }),
        });
        for (const c of chunks) res.write(c);
        res.end();
    }));

    // Аренда есть у доски, а помощник чужой — 404; её не знает никто (сервер перезапускали) — 410, помощник бросит пачку
    const leaseOf = (req, res) => {
        const r = leases.get(req.params.lease);
        if (!r) { send(req, res, 410, { reason: 'lease-unknown' }); return null; }
        if (r.helper !== req.helper.id) { send(req, res, 404, { error: 'Нет такой аренды' }); return null; }
        return r;
    };

    // Ответы на кадры одной части. ok — ответ для доски, reason — не сошлось (кадр посчитает сервер), error — помощник сам не смог
    async function checkResult(r, job) {
        if (r.error !== undefined) return ['decode', 'model', 'compose', 'source'].includes(r.error) ? { error: r.error } : { reason: 'error' };
        const want = new Set(job.kinds);
        for (const k of KINDS) if ((r[k] !== undefined) !== want.has(k)) return { reason: want.has(k) ? `missing-${k}` : `unexpected-${k}` };
        const answer = {};
        if (want.has('embeds')) {
            const e = P.decodeFloats(r.embeds, P.EMBED_LEN);
            if (!e || !e.every(Number.isFinite) || !e.some((x) => x !== 0)) return { reason: 'embeds' };
            answer.embed = e;
        }
        const names = want.has('tags') || want.has('faces') ? await tags.list() : null;
        const keptOf = (text) => {
            const kept = P.decodePairs(text);
            if (!kept || !names) return null;
            const seen = new Set();
            for (let i = 0; i < kept.length; i += 2) {
                const [num, p] = [kept[i], kept[i + 1]];
                if (num >= names.length || seen.has(num) || !(p >= tags.KEEP && p <= 1)) return null;
                seen.add(num);
            }
            return kept;
        };
        if (want.has('tags')) {
            const kept = keptOf(r.tags);
            if (!kept) return { reason: 'tags' };
            // У кадра без лиц рейтинг и яркость не нужны, а доска требует полную форму tagRaw
            answer.tags = { kept, rating: [], luma: 0 };
        }
        if (want.has('faces')) {
            if (!Array.isArray(r.faces) || r.faces.length > faces.FACES_PER_FRAME) return { reason: 'faces' };
            const rows = [];
            for (const f of r.faces) {
                const box = f?.box;
                const rating = P.decodeFloats(f?.rating, 4);
                const kept = keptOf(f?.tags);
                if (!Array.isArray(box) || box.length !== 5 || !box.slice(0, 4).every((v) => isInt(v, 0, 1e5)) || !(box[4] >= 0 && box[4] <= 1)) return { reason: 'faces' };
                if (Math.max(box[2], box[3]) < faces.MIN_FACE || box[0] >= job.w || box[1] >= job.h || box[2] > 2 * job.w || box[3] > 2 * job.h) return { reason: 'faces' };
                if (!kept || !rating || !rating.every((x) => x >= 0 && x <= 1) || !isInt(f.luma, 0, 255)) return { reason: 'faces' };
                // Не Float32Array: рейтинг округляет finishRated через map, и в float32 сотые вышли бы другими, чем у своего прогона
                rows.push({ box, kept, rating: Array.from(rating), luma: f.luma });
            }
            answer.faces = rows;
        }
        return { answer };
    }

    // Ошибка доски (WorkError): её статус и причина. Остальное — в общий обработчик
    const boardError = (req, res, e) => {
        if (!e.status || !e.reason) throw e;
        return send(req, res, e.status, e.status === 404 && !e.what ? { error: 'Нет такой аренды' } : { reason: e.reason, ...(e.what ? { what: e.what } : {}) });
    };

    router.post('/lease/:lease/results', wrap(async (req, res) => {
        const rec = leaseOf(req, res);
        if (!rec) return;
        const b = parse(req);
        if (!b || !Array.isArray(b.results) || b.results.length > P.MAX_LEASE) return send(req, res, 400, { error: 'Нужны results', reason: 'bad-body' });
        const mine = current();
        const v = b.versions || {};
        if (v.tags !== mine.tags || v.embed !== mine.embed || v.faces !== mine.faces || v.prepCode !== mine.prepCode) {
            store.markOld(req.helper.id, true);
            return stale(req, res);
        }
        const answers = [];
        const refused = new Map();   // n → причина: ответ не сошёлся с проверкой, кадр посчитает сервер
        for (const r of b.results) {
            const job = isInt(r?.n, 0, 1e6) ? rec.jobs.get(r.n) : null;
            if (!job) { answers.push({ n: r?.n }); continue; }
            const c = await checkResult(r, job);
            if (c.answer) answers.push({ n: r.n, ...c.answer });
            else if (c.error) answers.push({ n: r.n, error: c.error });
            else { refused.set(r.n, c.reason); answers.push({ n: r.n }); }
        }
        if (!work) return send(req, res, 410, { reason: 'lease-unknown' });
        let out;
        try { out = await work.results(req.helper.id, req.params.lease, { results: answers, took: Number.isFinite(b.took) ? b.took : undefined }); } catch (e) { return boardError(req, res, e); }
        // Пустой ответ { n } доска отвергает сама и отдаёт кадр серверу; причину пишем свою, а не «вид»
        const rejected = [...out.rejected.filter((x) => !refused.has(x.n)), ...[...refused].map(([n, reason]) => ({ n, reason }))];
        if (out.ttl) rec.deadline = now() + out.ttl;
        return send(req, res, 200, { accepted: out.accepted, late: out.late, rejected, ttl: out.ttl });
    }));

    // Кадр от помощника: [u32 длина миниатюры][миниатюра][u32 длина кадра][кадр] (protocol.packFrame). Подпись, часы, nonce и частота
    // проверены ещё до тела (router.use выше), по заявленному sha256 в заголовке. Здесь: аренда и задание свои, Content-Length в
    // пределе рецепта (иначе подписанный 413 — тело не читали), тело читается потоком не дальше заявленного и сверяется с заголовком,
    // ключ проверяется заново (отозвали или поставили на паузу, пока шла загрузка — файл не пишется). Оборванное тело — без ответа и без записи в журнал
    router.post('/lease/:lease([0-9a-f]{4,64})/frame/:n(\\d{1,6})', wrap(async (req, res) => {
        res.set('Connection', 'close');
        const rec = leaseOf(req, res);
        if (!rec) return;
        const job = rec.jobs.get(Number(req.params.n));
        if (!job?.compose) return send(req, res, 404, { error: 'Нет такого задания' });
        const declared = Number(req.get('content-length'));
        if (!Number.isInteger(declared) || declared < 8) return send(req, res, 400, { reason: 'bad-frame', what: 'body' });
        if (declared > job.compose.max + P.MAX_THUMB_BYTES + 8) return send(req, res, 413, { reason: 'too-big' });
        if (!work) return send(req, res, 410, { reason: 'lease-unknown' });
        // Помощник завис посреди тела: через FRAME_IDLE_MS тишины соединение рвём, а не держим до requestTimeout Node (300 с)
        req.setTimeout(router.frameIdleMs, () => req.destroy());
        const body = await new Promise((resolve) => {
            const chunks = [];
            let got = 0;
            let over = false;
            req.on('data', (c) => {
                if (over) return;
                got += c.length;
                frameBytes += c.length;
                if (got > declared) { over = true; resolve(null); return; }
                chunks.push(c);
            });
            req.on('end', () => resolve(Buffer.concat(chunks)));
            req.on('error', () => resolve(null));
            req.on('close', () => resolve(null));
        });
        req.setTimeout(0);
        res.removeHeader('Connection');
        if (!body || body.length !== declared) { if (!res.headersSent && !req.aborted && !req.destroyed) send(req, res, 400, { reason: 'bad-frame', what: 'body' }); return; }
        if (!P.same(P.sha256(body), req.bodySha)) return send(req, res, 400, { reason: 'bad-frame', what: 'body' });
        const fresh = await store.find(req.helper.id);
        if (!fresh || fresh.paused) {
            work.dropHelper?.(req.helper.id);
            return send(req, res, fresh ? 423 : 401, fresh ? { reason: 'paused' } : { error: 'Ключ отозван', reason: 'revoked' });
        }
        const parts = P.parseFrame(body);
        if (!parts) return send(req, res, 400, { reason: 'bad-frame', what: 'chunk' });
        let out;
        try { out = await work.frameUpload(req.helper.id, req.params.lease, Number(req.params.n), parts); } catch (e) {
            // Запись не вышла не из-за диска (EXDEV, EACCES, EIO): подписанный 500, а не обрыв, который помощник повторял бы трижды
            if (!e.status || !e.reason) { console.warn('[Помощник] кадр не записан:', e.code || e.message); return send(req, res, 500, { reason: 'write' }); }
            return boardError(req, res, e);
        }
        return send(req, res, 200, { ok: true, late: !!out.late });
    }));

    router.post('/lease/:lease/return', wrap(async (req, res) => {
        if (!leaseOf(req, res)) return;
        try { await work?.giveBack(req.helper.id, req.params.lease); } catch (e) { return boardError(req, res, e); }
        return send(req, res, 200, { ok: true });
    }));

    // Файлы моделей разбора: имя из своего списка, остальное — 404. Тело в сотни мегабайт заранее не подписать, а помощник
    // сверяет sha256 по своему коду — ответ без подписи
    router.get('/models/:name', (req, res) => {
        const spec = modelList().find((m) => m.name === req.params.name);
        if (!spec || !modelsDir) return res.status(404).json({ error: 'Нет такой модели' });
        res.sendFile(path.join(modelsDir, '_models', spec.name), { acceptRanges: true, dotfiles: 'deny', headers: { 'Content-Type': 'application/octet-stream' } }, (e) => {
            if (e && !res.headersSent) res.status(404).json({ error: 'Модель ещё не скачана' });
        });
    });

    // Тело больше предела и прочее — без подробностей
    router.use((e, req, res, next) => { // eslint-disable-line no-unused-vars
        if (res.headersSent) return;
        // Помощник оборвал запрос на середине тела (сон, сеть): ответить уже некому, и журнал не засоряем
        if (e.type === 'request.aborted') return;
        const status = e.status === 413 ? 413 : 500;
        if (status === 500) console.error('[Помощник]', e.message);
        res.status(status).json({ error: status === 413 ? 'Слишком большое тело' : 'Не вышло' });
    });

    // Для тестов: что видит доска
    router.leases = leases;
    router.frameBytes = () => frameBytes;
    router.frameIdleMs = FRAME_IDLE_MS;
    return router;
}

// Маршруты владельца: список, создать, новая команда, пауза, отозвать. Подключаются к /api/settings/helpers: туда пускает
// только владельца (utils/access.js), остальным — 403
function createHelpersAdmin({ store = helpersService, env = process.env, recall = null } = {}) {
    const router = express.Router();
    const wrap = (fn) => async (req, res) => {
        try { await fn(req, res); } catch (e) {
            res.status(e.status || 500).json({ error: e.status ? e.message : 'Не вышло' });
            if (!e.status) console.error('[Помощники]', e.message);
        }
    };
    const bad = (message) => Object.assign(new Error(message), { status: 400 });
    const shown = async () => ({
        helpers: await store.list(),
        // Образ задан при сборке (MIMIKIN_IMAGE) — поля нет, иначе человек вписывает свой
        image: { fixed: !!String(env.MIMIKIN_IMAGE || '').trim(), name: helpersService.imageOf({ kind: 'gpu' }, env).image },
    });
    const made = (body, kind, key) => {
        const address = helpersService.addressOf(body.address);
        if (!address) throw bad('Нужен адрес сервера для помощника вида http://192.168.1.20');
        return helpersService.commandOf({ kind, key, address, image: body.image }, env);
    };
    const kindOf = (body, fallback = 'cpu') => (body.kind === 'gpu' || body.gpu === true ? 'gpu' : body.kind === 'cpu' || body.gpu === false ? 'cpu' : fallback);

    router.get('/', wrap(async (req, res) => res.json(await shown())));
    router.post('/', wrap(async (req, res) => {
        const body = req.body || {};
        const kind = kindOf(body);
        made(body, kind, 'x');
        const { id, key } = await store.create({ name: body.name, kind });
        res.json({ id, key, ...made(body, kind, key), ...(await shown()) });
    }));
    router.post('/:id/command', wrap(async (req, res) => {
        const body = req.body || {};
        const row = (await store.list()).find((h) => h.id === req.params.id);
        if (!row) return res.status(404).json({ error: 'Нет такого помощника' });
        const kind = kindOf(body, row.kind);
        made(body, kind, 'x');
        const fresh = await store.renew(row.id, { kind });
        res.json({ id: row.id, key: fresh.key, ...made(body, kind, fresh.key), ...(await shown()) });
    }));
    router.post('/:id/outside', wrap(async (req, res) => {
        if (!(await store.setOutside(req.params.id, !!req.body?.outside))) return res.status(404).json({ error: 'Нет такого помощника' });
        res.json(await shown());
    }));
    router.post('/:id/pause', wrap(async (req, res) => {
        if (!(await store.setPaused(req.params.id, !!req.body?.paused))) return res.status(404).json({ error: 'Нет такого помощника' });
        res.json(await shown());
    }));
    // «Отозвать и пересчитать»: ключ отзывается сразу, ответы помощника снимаются по ключам во всех играх фоном (файлы
    // ответов читаются все, это десятки секунд). Пометка в базе (recall_pending) ставится до отзыва и снимается, когда ответы
    // сняты: перезапуск посреди дела доделывает resume(), а повторный вызов для отозванного, но недосчитанного разрешён.
    // Ответ — как у обычного отзыва; router.recalling — ожидание для тестов
    const running = new Map();   // id → обещание: одно снятие на помощника
    const runRecall = (id) => {
        if (running.has(id)) return running.get(id);
        const job = (async () => {
            try {
                const rows = await store.workOf(id);
                const r = recall ? await recall(rows) : null;
                await store.clearWork(id);
                await store.markRecall(id, false);
                console.log(`[Помощники] ответы помощника сняты: ${r ? `${r.removed} в ${r.games} играх` : 'нечем'}`);
            } catch (e) { console.warn('[Помощники] отзыв ответов не вышел:', e.message); } finally { running.delete(id); }
        })();
        running.set(id, job);
        return job;
    };
    router.post('/:id/recall', wrap(async (req, res) => {
        const state = await store.recallState(req.params.id);
        if (!state) return res.status(404).json({ error: 'Нет такого помощника' });
        const id = req.params.id;
        await store.markRecall(id, true);
        await store.revoke(id);
        router.recalling = runRecall(id);
        res.json({ ...(await shown()), recalling: true });
    }));
    // После старта сервера: отзыв, начатый до перезапуска, доделывается. Не отозванный до конца ключ (сервер упал между
    // пометкой и отзывом) отзывается здесь же
    router.resume = async () => {
        for (const id of await store.pendingRecalls()) {
            await store.revoke(id);
            router.recalling = runRecall(id);
        }
        return router.recalling;
    };
    router.delete('/:id', wrap(async (req, res) => {
        if (!(await store.revoke(req.params.id))) return res.status(404).json({ error: 'Нет такого помощника' });
        res.json(await shown());
    }));
    return router;
}

module.exports = createHelperRouter;
module.exports.createHelpersAdmin = createHelpersAdmin;
module.exports.isHomeAddress = isHomeAddress;
module.exports.fromHome = fromHome;
