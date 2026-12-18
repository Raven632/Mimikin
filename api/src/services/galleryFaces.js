const { spawn } = require('child_process');
const { ModelHolder, registerModels, modelFile, modelFailed, FFMPEG_ONE } = require('./galleryModels.js');
const { openSession } = require('./galleryWorker.js');

// Лица на кадрах сцен галереи — для «Кто есть кто» (peopleCg.js): у кого нет ни листа лиц, ни спрайта, лицо берём из сцен, где
// он есть. Детектор аниме-лиц deepghs face_detect_v1.4_n (YOLOv8n, 12 МБ, лицензия MIT; F1 авторов 0,94) — на том же
// onnxruntime, что разметчик и CLIP, и в той же очереди фонового разбора (gallery.js, facePass): сам по себе ~0,2 с на кадр,
// главное время уходит на разметчик обрезок. Скачивается один раз в _media/_models и проверяется по сумме
const BASE = 'https://huggingface.co/deepghs/anime_face_detection/resolve/main/face_detect_v1.4_n/';
const FILES = {
    model: { url: `${BASE}model.onnx`, name: 'face_detect_v1.4_n.onnx', sha256: 'fd860b650a4377046842c3cd80d01b0b408bdfbdb4acee5759630f82c6ef04a9', size: 12102558 },
};
registerModels(Object.values(FILES));
// Лица в файле — по этой модели и этой геометрии обрезки: изменили — считаются заново
const VERSION = `${FILES.model.sha256.slice(0, 12)}.1`;
const SIZE = 640;
// Порог — по F1 авторов (0,278), чуть выше: ложные лица (монета, мозаика) стоят дороже пропущенных
const CONF = 0.28;
const NMS = 0.45;
const TIMEOUT_MS = 30 * 1000;
// Лицо уже этого — слишком мелкое для обрезки в 128 точек
const MIN_FACE = 48;
// Тесная голова: квадрат в 1,4 ширины лица, низ чуть ниже подбородка. Рамка пошире (1,75) брала полкадра (замер на шести играх)
const HEAD = 1.4;
const CHIN = 0.02;
// Лиц на кадр, наименьший кадр (меньше — значок, не CG: лиц там не ищем), темнее этой яркости обрезку не берём
const FACES_PER_FRAME = 6;
const FACE_IMAGE_MIN = 300;
const FACE_LUMA = 40;

let ort = null;
try { ort = require('onnxruntime-node'); } catch { /* модуля нет — без лиц */ }

const iou = (a, b) => {
    const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
    const h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
    const i = Math.max(0, w) * Math.max(0, h);
    return i / (a[2] * a[3] + b[2] * b[3] - i);
};

// Рамка лица [x, y, w, h] → квадрат головы [x, y, сторона] внутри кадра w×h; cut — упёрлась в край
function headBox(b, w, h) {
    const side = Math.min(HEAD * Math.max(b[2], b[3]), w, h);
    const bottom = b[1] + b[3] + CHIN * side;
    const cut = b[0] + b[2] / 2 - side / 2 < 0 || bottom - side < 0 || b[0] + b[2] / 2 + side / 2 > w || bottom > h;
    return {
        box: [Math.round(Math.max(0, Math.min(w - side, b[0] + b[2] / 2 - side / 2))), Math.round(Math.max(0, Math.min(h - side, bottom - side))), Math.round(side)],
        cut,
    };
}

class GalleryFaces {
    constructor() {
        this.mediaDir = '';
        this.hold = new ModelHolder(() => this.open());
        this.failedAt = 0;
        this.queue = Promise.resolve();
        this.version = VERSION;
    }

    setDependencies({ mediaDir }) {
        this.mediaDir = mediaDir;
    }

    // GALLERY_VISION=0 — выключено, как и остальной разбор (тесты: ничего не качаем)
    get available() {
        return !!ort && !!this.mediaDir && process.env.GALLERY_VISION !== '0' && Date.now() - this.failedAt > 60 * 60 * 1000;
    }

    async open() {
        try {
            return await openSession(await modelFile(FILES.model, this.mediaDir), { intraOpNumThreads: 1, interOpNumThreads: 1 });
        } catch (e) {
            this.failedAt = modelFailed();
            console.warn(`[Галерея] лица в сценах выключены: ${e.message}`);
            return null;
        }
    }

    // Кадр размером w×h (file — файл картинки) → квадрат 640×640 RGB: кадр по центру, поля серые, прозрачное — тоже серое
    pixels(file, w, h) {
        const r = Math.min(SIZE / w, SIZE / h);
        const dw = Math.max(1, Math.round(w * r));
        const dh = Math.max(1, Math.round(h * r));
        const ox = Math.floor((SIZE - dw) / 2);
        const oy = Math.floor((SIZE - dh) / 2);
        return new Promise((resolve, reject) => {
            const proc = spawn('ffmpeg', ['-v', 'error', ...FFMPEG_ONE, '-i', file, '-filter_complex',
                `color=c=0x727272:s=${SIZE}x${SIZE}[b];[0:v]scale=${dw}:${dh}:flags=area[f];[b][f]overlay=${ox}:${oy}:format=auto,format=rgb24`,
                '-frames:v', '1', '-f', 'rawvideo', 'pipe:1']);
            const out = [];
            const timer = setTimeout(() => proc.kill('SIGKILL'), TIMEOUT_MS);
            proc.stdout.on('data', (d) => out.push(d));
            proc.on('error', (e) => { clearTimeout(timer); reject(e); });
            proc.on('close', (code) => {
                clearTimeout(timer);
                const raw = Buffer.concat(out);
                if (code !== 0 || raw.length < SIZE * SIZE * 3) return reject(new Error(`ffmpeg: ${code}`));
                resolve({ raw, r, ox, oy });
            });
        });
    }

    // Лица кадра: [[x, y, ширина, высота, уверенность]] в точках самого кадра, самые уверенные первыми. null — детектора нет
    detect(file, w, h) {
        const run = this.queue.then(() => this.hold.use(async (session) => {
            if (!session) return null;
            const { raw, r, ox, oy } = await this.pixels(file, w, h);
            const n = SIZE * SIZE;
            const x = new Float32Array(3 * n);
            for (let i = 0; i < n; i++) { x[i] = raw[i * 3] / 255; x[n + i] = raw[i * 3 + 1] / 255; x[2 * n + i] = raw[i * 3 + 2] / 255; }
            const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, SIZE, SIZE]) });
            const o = out[session.outputNames[0]];
            const d = o.data;
            const N = o.dims[2];
            const boxes = [];
            for (let i = 0; i < N; i++) {
                const c = d[4 * N + i];
                if (c < CONF) continue;
                const bw = d[2 * N + i] / r;
                const bh = d[3 * N + i] / r;
                boxes.push([(d[i] - ox) / r - bw / 2, (d[N + i] - oy) / r - bh / 2, bw, bh, c]);
            }
            boxes.sort((a, b) => b[4] - a[4]);
            const keep = [];
            for (const b of boxes) if (!keep.some((k) => iou(k, b) > NMS)) keep.push(b);
            return keep.map((b) => [...b.slice(0, 4).map((v) => Math.max(0, Math.round(v))), Math.round(b[4] * 100) / 100]);
        }));
        this.queue = run.catch(() => {});
        return run;
    }
}

// Лица кадра целиком (file — файл кадра, w×h — его размер): рамки детектора и сырой ответ разметчика по каждой обрезке.
// Общий код сервера и помощника разбора. { rows: [{ box: [x, y, w, h, уверенность], kept, rating, luma }] } — kept, rating, luma
// как у tags.tagRaw; обрезки только у первых FACES_PER_FRAME рамок от MIN_FACE (эти числа решает тот, кто режет).
// { fail } — не вышло: 'stop' — разбор выключили или игру обновили (stale), 'model' — модели нет, 'retry' — ошиблась,
// в следующий проход. turn — как пустить ход модели (на сервере — очередь фонового разбора, у помощника — сразу);
// detector и tags — подмена в тестах
async function frameRows(file, w, h, { turn = (fn) => fn(), stale = () => false, detector = module.exports, tags = require('./galleryTags.js') } = {}) {
    if (Math.min(w, h) < FACE_IMAGE_MIN) return { rows: [] };
    let found;
    if (!(await turn(async () => {
        if (stale()) return false;
        found = await detector.detect(file, w, h).catch(() => undefined);
        return true;
    }))) return { fail: 'stop' };
    if (found === null) return { fail: 'model' };
    if (found === undefined) return { fail: 'retry' };
    const rows = [];
    for (const b of found.slice(0, FACES_PER_FRAME)) {
        if (Math.max(b[2], b[3]) < MIN_FACE) continue;
        const { box } = headBox(b, w, h);
        // Обрезку режем и уменьшаем до 128 так же, как потом покажем человеку: разметчик видит то, что увидит он
        const pre = `crop=${box[2]}:${box[2]}:${box[0]}:${box[1]},scale=128:128:flags=area,`;
        let raw;
        if (!(await turn(async () => {
            if (stale()) return false;
            raw = await tags.tagRaw(file, pre).catch(() => undefined);
            return true;
        }))) return { fail: 'stop' };
        if (raw === null) return { fail: 'model' };
        if (raw === undefined) return { fail: 'retry' };
        rows.push({ box: b, ...raw });
    }
    return { rows };
}

// Из rows строки файла лиц: [x, y, w, h, уверенность, теги, рейтинг, x, y, сторона головы, упёрлась ли в край]. Сервер
// собирает их сам, и у помощника тоже: рамки головы, пороги MIN_FACE, FACES_PER_FRAME и FACE_LUMA, округление рейтинга
function finishRows(rows, w, h, tags = require('./galleryTags.js')) {
    const list = [];
    for (const r of rows.slice(0, FACES_PER_FRAME)) {
        if (Math.max(r.box[2], r.box[3]) < MIN_FACE) continue;
        const { box, cut } = headBox(r.box, w, h);
        const rated = tags.finishRated(r);
        // Тёмную обрезку (чёрный кадр, силуэт) не берём: она похожа на нашу завесу «ещё не встретили»
        if (rated.luma < FACE_LUMA) continue;
        list.push([...r.box, rated.tags, rated.rating, ...box, cut ? 1 : 0]);
    }
    return list;
}

module.exports = new GalleryFaces();
module.exports.GalleryFaces = GalleryFaces;
module.exports.headBox = headBox;
module.exports.MIN_FACE = MIN_FACE;
module.exports.iou = iou;
module.exports.frameRows = frameRows;
module.exports.finishRows = finishRows;
module.exports.FACES_PER_FRAME = FACES_PER_FRAME;
module.exports.FACE_IMAGE_MIN = FACE_IMAGE_MIN;
module.exports.FACE_LUMA = FACE_LUMA;
module.exports.FILES = FILES;
