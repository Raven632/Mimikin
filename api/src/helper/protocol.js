// Общее у сервера (routes/helper.js) и помощника разбора: ключ, подпись запросов и ответов, двоичные числа, «версия подготовки».
// Помощник — другой компьютер, который забирает кадры по сети, считает на них модели и возвращает ответы. Здесь только то, что
// обязано совпасть у обеих сторон; сети и моделей тут нет
const crypto = require('crypto');

// Меняется, когда меняется сам обмен (маршруты, формат тел). Не совпало — сервер отвечает 409: помощник старый или сервер старый
const HELPER_PROTOCOL = 1;
const KEY_PREFIX = 'mh1';
const HEADERS = { helper: 'x-mimikin-helper', time: 'x-mimikin-time', nonce: 'x-mimikin-nonce', sign: 'x-mimikin-sign' };
// Запрос принимается, если время в нём отличается от серверного не больше чем на это; повтор nonce — столько же и помнят
const CLOCK_MS = 5 * 60 * 1000;
const NONCE_MS = 10 * 60 * 1000;
const MAX_LEASE = 64;
const MAX_WAIT_MS = 20 * 1000;
const MAX_BODY = 2 * 1024 * 1024;
const MAX_PAIRS = 1000;
const EMBED_LEN = 512;
// Склейка кадров на помощнике (способность, а не новый протокол): версия формата рецепта, пределы файлов кадра и миниатюры, сколько
// начал sha256 помощник называет в одной аренде («у меня уже есть»)
const COMPOSE_CAP = 1;
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const MAX_THUMB_BYTES = 1024 * 1024;
const HAVE_MAX = 8192;

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (secret, text) => crypto.createHmac('sha256', String(secret)).update(text).digest('base64url');

// mh1.<id 8 hex>.<секрет 32 байта base64url>. Секрет по сети не ходит: им только подписывают
function newKey() {
    const id = crypto.randomBytes(4).toString('hex');
    const secret = crypto.randomBytes(32).toString('base64url');
    return { id, secret, key: `${KEY_PREFIX}.${id}.${secret}` };
}
function parseKey(key) {
    const m = /^mh1\.([0-9a-f]{8})\.([A-Za-z0-9_-]{43})$/.exec(String(key || '').trim());
    return m ? { id: m[1], secret: m[2] } : null;
}

// Подпись запроса: метод, адрес вместе со строкой запроса, время (мс), nonce и sha256 тела. Тело — ровно те байты, что ушли.
// bodySha256 — готовый хеш тела: кадр в 17 МБ сервер проверяет по заголовку ещё до чтения тела (routes/helper.js), а хеш самого
// тела сверяет потом
const signRequest = (secret, { method, path, time, nonce, body = '', bodySha256 = null }) =>
    hmac(secret, [String(method).toUpperCase(), path, time, nonce, bodySha256 || sha256(body)].join('\n'));
// Подпись ответа привязана к nonce запроса: старый ответ на новый запрос не подложить. У ответа lease тело — его шапка (JSON)
const signResponse = (secret, { nonce, time, status, body = '' }) =>
    hmac(secret, ['response', nonce, time, status, sha256(body)].join('\n'));

const same = (a, b) => {
    const x = Buffer.from(String(a));
    const y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// Числа — float32 LE в base64: сервер получает ровно те байты, что дал бы свой прогон, а тело втрое меньше, чем с JSON
function encodeFloats(list) {
    const b = Buffer.alloc(list.length * 4);
    for (let i = 0; i < list.length; i++) b.writeFloatLE(list[i], i * 4);
    return b.toString('base64');
}
// Не то число байт или не число — null
function decodeFloats(text, count) {
    if (typeof text !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
    const b = Buffer.from(text, 'base64');
    if (b.length !== count * 4) return null;
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) out[i] = b.readFloatLE(i * 4);
    return out;
}
// Теги — пары [u16 номер][f32 p], как в raw.kept у galleryTags.tagRaw: плоский массив [номер, p, номер, p…]
function encodePairs(kept) {
    const n = kept.length / 2;
    const b = Buffer.alloc(n * 6);
    for (let i = 0; i < n; i++) {
        b.writeUInt16LE(kept[i * 2], i * 6);
        b.writeFloatLE(kept[i * 2 + 1], i * 6 + 2);
    }
    return b.toString('base64');
}
// Больше maxPairs пар или обрезанный хвост — null
function decodePairs(text, maxPairs = MAX_PAIRS) {
    if (typeof text !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
    const b = Buffer.from(text, 'base64');
    if (b.length % 6 || b.length / 6 > maxPairs) return null;
    const kept = [];
    for (let i = 0; i < b.length; i += 6) kept.push(b.readUInt16LE(i), b.readFloatLE(i + 2));
    return kept;
}

// «У меня уже есть»: подряд первые 8 байт sha256 каждой картинки слоёв в кэше помощника, свежие первыми, не больше HAVE_MAX.
// base64 из 8192 записей — 88 КБ, в 2 МБ тела аренды помещается с запасом. Начало в 8 байт путает две картинки раз на 2^64: если
// всё же спутало, помощник ответит error 'source' и получит картинку целиком
function encodeHave(shas) {
    const list = [...shas].slice(0, HAVE_MAX).filter((x) => /^[0-9a-f]{64}$/.test(x));
    return Buffer.concat(list.map((x) => Buffer.from(x.slice(0, 16), 'hex'))).toString('base64');
}
// Set из 16-значных hex-начал; не то число байт или не base64 — null
function decodeHave(text) {
    if (text === undefined || text === '') return new Set();
    if (typeof text !== 'string' || text.length > HAVE_MAX * 11 + 8 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
    const b = Buffer.from(text, 'base64');
    if (b.length % 8 || b.length / 8 > HAVE_MAX) return null;
    const out = new Set();
    for (let i = 0; i < b.length; i += 8) out.add(b.subarray(i, i + 8).toString('hex'));
    return out;
}

// Тело загрузки кадра: [u32 LE длина миниатюры][миниатюра][u32 LE длина кадра][кадр]. Миниатюра первой: она мала, и сервер
// видит размеры раньше
function packFrame(thumb, frame) {
    const a = Buffer.alloc(4);
    a.writeUInt32LE(thumb.length);
    const b = Buffer.alloc(4);
    b.writeUInt32LE(frame.length);
    return Buffer.concat([a, thumb, b, frame]);
}
// { thumb, frame } или null: обрезано, длина не сходится, есть хвост после кадра, пустые части
function parseFrame(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 8) return null;
    const tl = buf.readUInt32LE(0);
    if (!tl || 4 + tl + 4 > buf.length) return null;
    const fl = buf.readUInt32LE(4 + tl);
    if (!fl || 4 + tl + 4 + fl !== buf.length) return null;
    return { thumb: buf.subarray(4, 4 + tl), frame: buf.subarray(8 + tl) };
}

// Версии, которыми помощник и сервер сверяются в hello и в каждой части ответов. embed — модель векторов, не подписи
function versionsOf({ tags, vision, faces }) {
    return { tags: tags.version, embed: vision.embedModel, faces: faces.version };
}

// «Код подготовки»: строки фильтров ffmpeg и числа трёх подготовок кадра, как они лежат в коде. Другой код — у помощника
// получились бы другие пиксели, а значит другие ответы. Берём исходный текст самих функций pixels (в нём фильтры и размеры)
// и общие флаги ffmpeg
function prepCode({ tags, vision, faces, ffmpegOne }) {
    const text = [tags.pixels, vision.pixels, faces.pixels].map((f) => String(f)).join('\n') + JSON.stringify(ffmpegOne);
    return sha256(text).slice(0, 16);
}

module.exports = {
    HELPER_PROTOCOL, KEY_PREFIX, HEADERS, CLOCK_MS, NONCE_MS, MAX_LEASE, MAX_WAIT_MS, MAX_BODY, MAX_PAIRS, EMBED_LEN,
    COMPOSE_CAP, MAX_FRAME_BYTES, MAX_THUMB_BYTES, HAVE_MAX, encodeHave, decodeHave, packFrame, parseFrame,
    sha256, newKey, parseKey, signRequest, signResponse, same,
    encodeFloats, decodeFloats, encodePairs, decodePairs, versionsOf, prepCode,
};
