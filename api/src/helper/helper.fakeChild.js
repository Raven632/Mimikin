// Поддельный процесс моделей для helper.test.js: то же сообщение, что у modelProcess.js, но вместо моделей — детерминированные
// числа из пикселей кадра. ffmpeg настоящий (те же pixels(), что у сервера), а лица идут через настоящий frameRows с
// подставным детектором и разметчиком. Модели в тестах не качаем
const crypto = require('crypto');
const fs = require('fs');
const tags = require('../services/galleryTags.js');
const vision = require('../services/galleryVision.js');
const faces = require('../services/galleryFaces.js');

const digest = (buf, salt) => crypto.createHash('sha256').update(salt).update(buf).digest();
// Числа из хэша: 0…1, float32
const numbers = (buf, salt, count) => {
    const out = new Float32Array(count);
    let h = digest(buf, salt);
    for (let i = 0; i < count; i++) {
        if (i && i % 8 === 0) h = digest(h, salt);
        out[i] = h.readUInt32LE((i % 8) * 4) / 0xffffffff;
    }
    return out;
};

const fakeEmbed = (px) => numbers(px, 'embed', 512);
// kept как у tagRaw: [номер, p…] для p ≥ 0,2, номера по возрастанию
function fakeTagRaw(px) {
    const p = numbers(px, 'tags', 40);
    const kept = [];
    for (let i = 0; i < p.length; i++) if (p[i] >= 0.2) kept.push(i * 7, p[i]);
    let sum = 0;
    for (let i = 0; i < px.length; i += 3) sum += 0.114 * px[i] + 0.587 * px[i + 1] + 0.299 * px[i + 2];
    return { kept, rating: Array.from(numbers(px, 'rating', 4)), luma: Math.round(sum / (px.length / 3)) };
}
// Детектор: две рамки по хэшу файла — одна нормальная, одна мельче MIN_FACE (её режет frameRows)
const fakeDetector = {
    async detect(file) {
        const h = digest(fs.readFileSync(file), 'faces');
        return [[40 + h[0] % 60, 40 + h[1] % 60, 90 + h[2] % 30, 90 + h[3] % 30, 0.9], [200, 200, 20, 20, 0.5]];
    },
};
const fakeTags = { async tagRaw(file, pre) { return fakeTagRaw(await tags.pixels(file, pre)); } };

if (process.env.MIMIKIN_CHILD_EP) {
    const delay = Number(process.env.FAKE_DELAY_MS) || 0;
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // Простой — как у настоящего: сообщить родителю и ждать quit
    const idleMs = Number(process.env.MIMIKIN_CHILD_IDLE_MS) || 60000;
    let timer = null;
    const rest = () => { clearTimeout(timer); timer = setTimeout(() => process.send({ type: 'idle' }), idleMs); };
    process.on('message', async (m) => {
        if (m.op === 'quit') process.exit(0);
        clearTimeout(timer);
        try {
            // Кадр с этой меткой роняет процесс (проверка перезапуска)
            if (fs.readFileSync(m.file).includes('CRASHME')) process.exit(1);
            if (delay) await sleep(delay);
            if (m.op === 'embed') process.send({ id: m.id, ok: true, result: { embed: fakeEmbed(await vision.pixels(m.file)) } });
            else if (m.op === 'tags') process.send({ id: m.id, ok: true, result: { raw: fakeTagRaw(await tags.pixels(m.file)) } });
            else {
                const res = await faces.frameRows(m.file, m.w, m.h, { detector: fakeDetector, tags: fakeTags });
                process.send({ id: m.id, ok: true, result: { rows: res.rows } });
            }
        } catch (e) {
            process.send({ id: m.id, error: /^ffmpeg/.test(e.message) ? 'decode' : 'model' });
        }
        rest();
    });
    process.on('disconnect', () => process.exit(0));
    process.send({ type: 'ready', device: { ep: 'cpu', reason: '' } });
    rest();
}

module.exports = { fakeEmbed, fakeTagRaw, fakeDetector, fakeTags };
