const os = require('os');
const path = require('path');

// Настройки помощника разбора (main.js) из окружения контейнера. Здесь же — два решения, которые Dockerfile.helper и сам помощник
// должны брать из одного места: на чём считают модели (EP) и какой onnxruntime в образе
//   node src/helper/settings.js ort-version   → версию для сборки образа; ep → выбранный EP

// Версия onnxruntime-node в образе помощника. Серверу она не обязательна: видеокарта и так считает не побитно, а точность
// проверяют контрольные кадры. CUDA-сборка под RTX 50 (Blackwell) может потребовать более новую, чем у сервера (api/package.json)
const ORT_VERSION = '1.21.0';

// На чём считают модели: 'cuda' — видеокарта NVIDIA (не открылась — сам переходит на процессор), 'cpu' — процессор. Образ с
// видеокартой ставит MIMIKIN_HELPER_EP=cuda, образ сервера (команда helper) — не ставит, и считает процессор.
// CLIP считает процессор всегда (проба K0: на видеокарте он расходится с сервером побитно и не быстрее): cuda — это WD и лица
const EPS = ['cuda', 'cpu'];

const MB = 1024 * 1024;
const memory = () => {
    const limit = process.constrainedMemory?.() || 0;
    return limit > 0 ? Math.min(limit, os.totalmem()) : os.totalmem();
};

// Сколько процессов WD на процессоре: по одному потоку каждому, два ядра остаются системе (и ПК за работой), на процесс около
// 0,7 ГБ памяти и гигабайт — ей самой. Не больше 8
function cpuProcs(cores = os.availableParallelism(), bytes = memory()) {
    return Math.max(1, Math.min(cores - 2, Math.floor((bytes / (1024 * MB) - 1) / 0.7), 8));
}

// Мест склейки кадров (ffmpeg на процессоре). С видеокартой половина ядер минус процессы CLIP (они тоже на процессоре), без неё
// четверть: там процессор занят ещё и WD. Не меньше одного
function composeSlots(ep, cores, clipProcs) {
    return Math.max(1, ep === 'cuda' ? Math.floor(cores / 2) - clipProcs : Math.floor(cores / 4));
}

function int(text, def, min, max) {
    const n = Number.parseInt(text, 10);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
}

// Всё, что читает помощник из окружения. env — для тестов
function fromEnv(env = process.env) {
    const ep = String(env.MIMIKIN_HELPER_EP || 'cpu').toLowerCase();
    const cores = os.availableParallelism();
    const procs = int(env.MIMIKIN_HELPER_PROCS, 0, 0, 16);
    const useEp = EPS.includes(ep) ? ep : 'cpu';
    const bytes = memory();
    return {
        url: String(env.MIMIKIN_URL || '').trim().replace(/\/+$/, ''),
        key: String(env.MIMIKIN_HELPER || '').trim(),
        ep: EPS.includes(ep) ? ep : 'cpu',
        epWrong: !EPS.includes(ep),
        // Корень моделей: файлы лежат в <корень>/_models/<имя> — так их ищет и сервер (modelFile). Том образа — /models
        modelsDir: path.resolve(env.MIMIKIN_MODELS || '/models'),
        // Сколько процессов WD (процессор) или процессов CLIP (видеокарта): руками
        procs,
        // Кадров в подготовке одновременно: ядра / 2
        prep: int(env.MIMIKIN_HELPER_PREP, Math.max(2, Math.floor(cores / 2)), 1, 64),
        idleMs: int(env.MIMIKIN_HELPER_IDLE_MS, 5 * 60 * 1000, 1000, 24 * 3600 * 1000),
        // Склейка кадров: сколько мест (0 — выключена, помощник считает только модели), кэш картинок слоёв в tmpfs (не больше
        // четверти памяти; без tmpfs main.js его обнуляет) и сколько памяти отдать ffmpeg одновременно
        compose: int(env.MIMIKIN_HELPER_COMPOSE, composeSlots(useEp, cores, procs || (cores >= 8 ? 2 : 1)), 0, 64),
        cacheMb: Math.min(int(env.MIMIKIN_HELPER_CACHE_MB, 1024, 0, 1024 * 1024), Math.floor(bytes / MB / 4)),
        composeMemMb: int(env.MIMIKIN_HELPER_COMPOSE_MEM_MB, Math.min(1536, Math.floor(bytes / MB / 4)), 64, 1024 * 1024),
    };
}

module.exports = { ORT_VERSION, EPS, cpuProcs, composeSlots, fromEnv, memory };

if (require.main === module) {
    const cmd = process.argv[2];
    if (cmd === 'ort-version') console.log(ORT_VERSION);
    else if (cmd === 'ep') console.log(fromEnv().ep);
    else { console.error('node settings.js ort-version | ep'); process.exit(2); }
}
