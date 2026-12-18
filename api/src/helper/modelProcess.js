// Процесс моделей помощника разбора: запускается из procs.js через child_process.fork. Здесь живут сессии onnxruntime (в своей нити
// по galleryWorker.js), а главный процесс помощника моделей не держит. Считает ровно тем же кодом, что сервер: vision.embedOf,
// tags.tagRaw, faces.frameRows — сырые ответы, а ответ из них собирает сервер.
//   родитель → { id, op: 'embed' | 'tags' | 'faces', file, w, h } или { op: 'quit' }
//   процесс → { type: 'ready', device } | { type: 'device', device } | { type: 'idle' } | { id, ok, result } | { id, error }
// Простой IDLE_MS: процесс говорит idle, и родитель закрывает его, если работы не поручал. Только так контекст CUDA (0,3–0,5 ГБ
// видеопамяти, пока процесс жив) возвращается играм
const path = require('path');
// TF32 выключен до того, как откроется первая сессия: с ним видеокарта считает WD и лица чуть иначе, чем сервер (проба K0: 2 тега
// на 200 кадров), без него — побитно. Образ ставит ту же переменную; у onnxruntime-node отдельной настройки TF32 нет
process.env.NVIDIA_TF32_OVERRIDE = '0';
const tags = require('../services/galleryTags.js');
const vision = require('../services/galleryVision.js');
const faces = require('../services/galleryFaces.js');
const { openSession, setSessionDefaults } = require('../services/galleryWorker.js');

const dir = process.env.MIMIKIN_CHILD_DIR || '';
const wanted = process.env.MIMIKIN_CHILD_EP === 'cuda' ? 'cuda' : 'cpu';
const IDLE_MS = Number(process.env.MIMIKIN_CHILD_IDLE_MS) || 5 * 60 * 1000;
for (const s of [tags, vision, faces]) s.setDependencies({ mediaDir: dir });

let device = { ep: 'cpu', reason: '' };
let busy = 0;
let timer = null;
const send = (m) => { if (process.connected) process.send(m); };

// Видеокарта не открылась — дальше на процессоре, и родитель узнаёт об этом (device в hello и в «Настройках»)
function fallback(reason) {
    setSessionDefaults({ executionProviders: ['cpu'] });
    for (const s of [tags, vision, faces]) s.failedAt = 0;
    device = { ep: 'cpu', reason: String(reason).slice(0, 200) };
    send({ type: 'device', device });
}

// Проба CUDA на самой маленькой модели (детектор лиц, 12 МБ): только 'cuda' без запасного процессора, иначе onnxruntime
// молча считал бы на процессоре, и мы приняли бы это за видеокарту. Не вышло — fallback
async function init() {
    if (wanted === 'cuda') {
        try {
            setSessionDefaults({ executionProviders: ['cuda'] });
            const probe = await openSession(path.join(dir, '_models', faces.FILES.model.name), { intraOpNumThreads: 1, interOpNumThreads: 1 });
            await probe.release();
            setSessionDefaults({ executionProviders: ['cuda', 'cpu'] });
            device = { ep: 'cuda', reason: '' };
        } catch (e) {
            fallback(e.message);
        }
    }
    send({ type: 'ready', device });
}

// null — модели нет или она не открылась
async function run(m) {
    if (m.op === 'embed') return vision.embedOf(m.file).then((e) => e && { embed: e });
    if (m.op === 'tags') return tags.tagRaw(m.file).then((raw) => raw && { raw });
    const res = await faces.frameRows(m.file, m.w, m.h);
    if (res.fail === 'model') return null;
    // retry — детектор или разметчик обрезки споткнулись (ffmpeg): тот же ответ, что у «не прочитать»
    if (res.fail) throw new Error('ffmpeg: retry');
    return { rows: res.rows };
}

async function job(m) {
    busy++;
    clearTimeout(timer);
    try {
        let result = await run(m);
        // Видеокарта открылась на пробе, а модель на ней нет (нет памяти, ядра под sm_120): один раз пробуем процессором
        if (result === null && device.ep === 'cuda') {
            fallback('модель не открылась на видеокарте');
            result = await run(m);
        }
        if (result === null) send({ id: m.id, error: 'model' });
        else send({ id: m.id, ok: true, result });
    } catch (e) {
        // В сообщении может быть путь временного файла: наружу уходит только вид ошибки
        send({ id: m.id, error: /^ffmpeg/.test(e.message) ? 'decode' : 'model', detail: String(e.message).replace(/\/\S+/g, '…').slice(0, 120) });
    } finally {
        busy--;
        rest();
    }
}

function rest() {
    clearTimeout(timer);
    if (busy) return;
    timer = setTimeout(() => send({ type: 'idle' }), IDLE_MS);
}

process.on('message', (m) => {
    if (m.op === 'quit') process.exit(0);
    else job(m);
});
// Родитель закончился (упал, убит) — процесс моделей без него не нужен
process.on('disconnect', () => process.exit(0));
init().then(rest);
