// Тело ответа POST /api/helper/lease со входами: [u32 LE длина][JSON-шапка], дальше по порядку n каждый вход как
// [u32 LE длина][байты] (так его пишет сервер, routes/helper.js). Шапка подписана
// сервером (она несёт sha256 каждого входа), поэтому входы сверяются по ней, а целиком тело не подписывается
//   head = { lease, ttl, jobs: [{ n, kinds, type: 'thumb' | 'image' | 'frame', size, sha256, w, h, compose? }], blobs?: [{ sha256, size }] }
// У задания 'frame' вход пустой (0 байт): кадр помощник склеивает сам по рецепту compose из картинок, что лежат в blobs, а
// блобы идут после всех входов, по порядку head.blobs. Помощнику без склейки (нет caps в запросе) шапка и тело прежние
const crypto = require('crypto');

function packLease(head, inputs, blobs = []) {
    const json = Buffer.from(JSON.stringify(head));
    const len = Buffer.alloc(4);
    len.writeUInt32LE(json.length);
    const framed = [...inputs, ...blobs].flatMap((b) => { const l = Buffer.alloc(4); l.writeUInt32LE(b.length); return [l, b]; });
    return { json, body: Buffer.concat([len, json, ...framed]) };
}

// { json (байты шапки, как подписаны), head, inputs: [Buffer], blobs: [Buffer] } или null — тело обрезано или шапка не разбирается
function parseLease(buf) {
    if (buf.length < 4) return null;
    const len = buf.readUInt32LE(0);
    if (4 + len > buf.length) return null;
    const json = buf.subarray(4, 4 + len);
    let head;
    try { head = JSON.parse(json.toString('utf8')); } catch { return null; }
    if (!head || !Array.isArray(head.jobs)) return null;
    const inputs = [];
    let at = 4 + len;
    for (const job of head.jobs) {
        if (at + 4 > buf.length) return null;
        const size = buf.readUInt32LE(at);
        at += 4;
        if (!Number.isInteger(job.size) || size !== job.size || at + size > buf.length) return null;
        inputs.push(buf.subarray(at, at + size));
        at += size;
    }
    const blobs = [];
    for (const blob of Array.isArray(head.blobs) ? head.blobs : []) {
        if (at + 4 > buf.length) return null;
        const size = buf.readUInt32LE(at);
        at += 4;
        if (!Number.isInteger(blob?.size) || size !== blob.size || at + size > buf.length) return null;
        blobs.push(buf.subarray(at, at + size));
        at += size;
    }
    return { json, head, inputs, blobs };
}

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

module.exports = { packLease, parseLease, sha256 };
