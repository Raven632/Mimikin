const { spawn } = require('child_process');
const tags = require('./galleryTags.js');
const { iou } = require('./galleryFaces.js');

// Контрольные кадры помощника разбора (pictureWork.js): сервер сам считает ответ на кадр, который уже посчитал помощник, и
// сверяет. Видеокарта считает не побитно, и ответы помощника принимаются «с проверкой»: допуски ниже, а три промаха из
// последних двадцати ставят помощника на паузу. Эталон — только то, что сервер посчитал сам сейчас: ответы из файлов игр
// (свои помощника и их копии через borrowed) сюда не попадают, их происхождение по файлу не узнать

const SURE_Q = Math.ceil(tags.SURE * 255);   // «видимый» тег — как в ленте (feedAlbums)
const TAG_VISIBLE = 1;                       // видимые теги отличаются не больше чем на столько
const TAG_Q = 2;                             // у общих тегов уверенность отличается не больше чем на столько (шаги 1/255)
// Векторы CLIP: модель квантована (q8), и на процессоре другого поколения целочисленные ядра считают её чуть иначе. 21.11 у
// помощника cos с сервером был 0,989–0,995 даже на чёрном кадре, хотя теги того же кадра сходились побайтно, — прежний порог
// 0,995 ставил исправного помощника на паузу. 0,98 всё ещё выше «той же картинки» в поиске (0,97, gallery.js), а мусор даёт cos около нуля
const COSINE = 0.98;
const FACE_IOU = 0.9;

const pairsOf = (value) => {
    const list = tags.unpack(value);
    const m = new Map();
    for (let i = 0; i < list.length; i += 2) m.set(list[i], list[i + 1]);
    return m;
};

function sameTags(a, b) {
    const x = pairsOf(a);
    const y = pairsOf(b);
    let diff = 0;
    for (const [k, q] of x) {
        const o = y.get(k);
        if (o !== undefined && Math.abs(o - q) > TAG_Q) return false;
        if (q >= SURE_Q && !(o >= SURE_Q)) diff++;
    }
    for (const [k, q] of y) if (q >= SURE_Q && !(x.get(k) >= SURE_Q)) diff++;
    return diff <= TAG_VISIBLE;
}

function sameEmbed(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const x = Buffer.from(a, 'base64');
    const y = Buffer.from(b, 'base64');
    if (x.length !== y.length || !x.length) return false;
    let dot = 0;
    let nx = 0;
    let ny = 0;
    for (let i = 0; i < x.length; i++) {
        const p = (x[i] << 24) >> 24;   // int8 из байта
        const q = (y[i] << 24) >> 24;
        dot += p * q;
        nx += p * p;
        ny += q * q;
    }
    return nx > 0 && ny > 0 && dot / Math.sqrt(nx * ny) >= COSINE;
}

// Лица: столько же лиц, и у каждого рамка с IoU не меньше 0,9 у ещё не занятой рамки сервера
function sameFaces(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    const used = new Set();
    for (const r of a) {
        const j = b.findIndex((o, i) => !used.has(i) && iou(r, o) >= FACE_IOU);
        if (j < 0) return false;
        used.add(j);
    }
    return true;
}

// Кадр склейки, который прислал помощник, и свой кадр сервера. Тот же ffmpeg и тот же код склейки на x86 дают одинаковые байты
// (на разных SIMD — проба критика) — тогда «exact». Другая архитектура или версия swscale округляют иначе: тогда оба кадра
// декодируются в RGBA и должны сойтись по трём условиям сразу — те же размеры, PSNR каждого канала не ниже 40 дБ и ни в одном
// квадрате 16×16 средняя разница не больше 8. Пропавший слой (лицо 100×100 на 1280×720 — ~28 дБ) и капля пота 30×30 (разница
// в квадрате ~100) под них попадают, а округление нет. → 'exact' | 'pixels' | '' (не сошлось)
// У миниатюры (lossy q70, 360 точек) то же округление кодер раздувает: у одного и того же кадра с -cpuflags 0 PSNR вышел 39–42 дБ
// (кадр — 44–49), а сдвиг слоя на одну точку — 27–31 дБ и квадрат с разницей 10–19. Порог для неё 36 дБ, квадраты — те же
const PSNR_MIN = 40;
const PSNR_THUMB = 36;
const BLOCK = 16;
const BLOCK_DIFF = 8;

// WebP → { w, h, rgba }. Читаем через ffmpeg со стандартного входа: файлов у кадров этой проверки нет
function decodeRgba(buf, { w, h }) {
    return new Promise((resolve, reject) => {
        const proc = spawn('ffmpeg', ['-v', 'error', '-f', 'webp_pipe', '-i', 'pipe:0', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
        const out = [];
        let err = '';
        const timer = setTimeout(() => proc.kill('SIGKILL'), 30000);
        proc.stdout.on('data', (d) => out.push(d));
        proc.stderr.on('data', (d) => { err += d; });
        proc.stdin.on('error', () => {});
        proc.on('error', (e) => { clearTimeout(timer); reject(e); });
        proc.on('close', (code) => {
            clearTimeout(timer);
            const rgba = Buffer.concat(out);
            if (code !== 0 || rgba.length !== w * h * 4) reject(new Error(`ffmpeg: ${code} ${err.slice(-120)}`));
            else resolve(rgba);
        });
        proc.stdin.end(buf);
    });
}

function closeEnough(a, b, w, h, psnrMin = PSNR_MIN) {
    const n = w * h;
    const sq = [0, 0, 0, 0];
    for (let i = 0; i < n * 4; i++) { const d = a[i] - b[i]; sq[i & 3] += d * d; }
    for (const s of sq) if (s && 10 * Math.log10((255 * 255 * n) / s) < psnrMin) return false;
    const bx = Math.ceil(w / BLOCK), by = Math.ceil(h / BLOCK);
    for (let j = 0; j < by; j++) {
        for (let i = 0; i < bx; i++) {
            let sum = 0, cnt = 0;
            for (let y = j * BLOCK; y < Math.min(h, (j + 1) * BLOCK); y++) {
                for (let x = i * BLOCK; x < Math.min(w, (i + 1) * BLOCK); x++) {
                    const at = (y * w + x) * 4;
                    sum += Math.abs(a[at] - b[at]) + Math.abs(a[at + 1] - b[at + 1]) + Math.abs(a[at + 2] - b[at + 2]) + Math.abs(a[at + 3] - b[at + 3]);
                    cnt += 4;
                }
            }
            if (sum / cnt > BLOCK_DIFF) return false;
        }
    }
    return true;
}

async function sameFrame(a, b, { w, h, thumb = false }) {
    if (!Buffer.isBuffer(a) || !Buffer.isBuffer(b)) return '';
    if (a.equals(b)) return 'exact';
    const [x, y] = await Promise.all([decodeRgba(a, { w, h }), decodeRgba(b, { w, h })]);
    return closeEnough(x, y, w, h, thumb ? PSNR_THUMB : PSNR_MIN) ? 'pixels' : '';
}

const same = (kind, mine, theirs) => (kind === 'tags' ? sameTags(mine, theirs) : kind === 'embeds' ? sameEmbed(mine, theirs) : sameFaces(mine, theirs));

// Решения по помощнику: какой кадр сверять и когда пора на паузу. Состояние — в памяти: после перезапуска сервера помощник
// снова проходит стартовые кадры, это недорого
class Checker {
    // Частота у новичка выше: первые early кадров после стартовых — 1 из 50 (лица 1 из 25), потом 1 из 200 (лица 1 из 100). Лица
    // дороже: сервер считает кадр целиком (на слабой машине секунды). gap — потолок тишины: столько принятых кадров подряд без
    // сверки не бывает, даже если жребий не выпал. Помощник, что начал отдавать мусор позже, ловится за сотни кадров, а не тысячи
    constructor({ start = 8, other = 20, early = 1000, earlyRate = 1 / 50, earlyFaceRate = 1 / 25, rate = 1 / 200, faceRate = 1 / 100, gap = 400,
        window = 20, misses = 3, rand = Math.random } = {}) {
        Object.assign(this, { start, other, early, earlyRate, earlyFaceRate, rate, faceRate, gap, window, misses, rand });
        this.state = new Map();   // помощник → { seen, quiet, last: [bool], other }
    }

    of(id) {
        let s = this.state.get(id);
        if (!s) { s = { seen: 0, quiet: 0, last: [], other: false }; this.state.set(id, s); }
        return s;
    }

    // Другой ffmpeg у помощника — на старте больше кадров
    setOther(id, other) { this.of(id).other = !!other; }

    forget(id) { this.state.delete(id); }

    // Взять ли этот принятый кадр (type 'image' — лица) на сверку: первые start, дальше случайно, чаще пока помощник новый
    pick(id, type) {
        const s = this.of(id);
        s.seen++;
        const first = s.other ? this.other : this.start;
        const faces = type === 'image';
        const chance = s.seen <= first + this.early ? (faces ? this.earlyFaceRate : this.earlyRate) : (faces ? this.faceRate : this.rate);
        const take = s.seen <= first || s.quiet + 1 >= this.gap || this.rand() < chance;
        s.quiet = take ? 0 : s.quiet + 1;
        return take;
    }

    // Итог сверки. → true, когда пора на паузу (3 промаха из последних 20)
    record(id, ok) {
        const s = this.of(id);
        s.last.push(!!ok);
        if (s.last.length > this.window) s.last.shift();
        return s.last.filter((x) => !x).length >= this.misses;
    }
}

module.exports = { Checker, same, sameTags, sameEmbed, sameFaces, sameFrame };
