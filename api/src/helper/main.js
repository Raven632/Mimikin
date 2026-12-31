const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const protocol = require('./protocol.js');
const { fromEnv, cpuProcs } = require('./settings.js');
const { ensureModels, ModelsError } = require('./models.js');
const { ModelPool, FrameError } = require('./procs.js');
const { parseLease, sha256 } = require('./lease.js');
const { SourceCache } = require('./cache.js');
const { composeJob: realComposeJob } = require('./compose.js');
const sceneCompose = require('../services/sceneCompose.js');

// Помощник разбора: другой компьютер (лучше с видеокартой NVIDIA) забирает у своего Mimikin кадры, считает на них модели и
// возвращает ответы. Запуск: node src/helper/main.js, всё из окружения (settings.js). Ходит только наружу, к одному адресу
// MIMIKIN_URL; каждый запрос подписан ключом (protocol.js), ответы сервера он тоже проверяет по подписи. Картинки живут в
// памяти и во временных файлах в /tmp (ffmpeg читает файл) — там должен быть tmpfs; в журнале только числа
const NAME = '[Помощник]';
const TIMING = {
    backoffMs: 5000,             // пауза после ошибки сети, растёт вдвое
    backoffMaxMs: 5 * 60 * 1000,
    oldMs: 10 * 60 * 1000,       // «устарел», «не из домашней сети», «модели не те»: спросить снова через это время
    pausedMs: 30 * 1000,         // сервер сказал «пауза» или «разбор выключен»
    modelsMs: 10 * 60 * 1000,    // /models не на запись или модель не скачалась
    heartbeatMs: 15 * 1000,      // пустая часть ответов продлевает аренду, пока кадры считаются
    partMs: 2000,                // готовые ответы уходят не позже чем через это
    partMax: 8,                  // или когда их набралось столько
    emptyMs: 1000,               // не чаще раза в секунду спрашивать, если кадров не было
    waitMs: 20 * 1000,           // сколько сервер может держать запрос аренды (прокси рвут на 60 с)
    stopMs: 3000,                // на возврат аренд при остановке
    firstLease: 4,               // первая аренда нового помощника
    targetSeconds: 10,           // дальше берём кадров на столько секунд работы
    clockTries: 3,
    bodyIdleMs: 20 * 1000,       // тело ответа аренды: обрыв, только если столько не пришло ни байта (а не за всё время)
    composeMs: 60 * 1000,        // один ffmpeg склейки
    uploadMs: 60 * 1000,         // ответ сервера на загрузку кадра (счёт с отправки тела)
    uploadRetryMs: [1000, 2000, 4000],   // паузы перед повторами загрузки кадра
    ratePauseMs: 2000,           // подписанный 429 на кадр: первая пауза, дальше вдвое
    rateMaxMs: 60 * 1000,
};

const ERROR_PATH = /\/\S+/g;
// Что пишем в журнал об ошибке: без путей (в них может быть имя временного файла)
const brief = (e) => String(e?.message || e).replace(ERROR_PATH, '…').slice(0, 160);

const run = (cmd, args, timeout = 5000) => new Promise((resolve) => {
    execFile(cmd, args, { timeout }, (e, out) => resolve(e ? '' : String(out)));
});

// ffmpeg, как его видит помощник: версия, swscale и webp. Не совпало с сервером — не причина остановки, а повод сверять больше
async function ffmpegInfo() {
    const out = await run('ffmpeg', ['-version']);
    const swscale = /^libswscale\s+(.+)$/m.exec(out)?.[1]?.replace(/\s+/g, ' ') || '';
    const webp = (await run('dpkg-query', ['-W', '-f=${Version}', 'libwebp7'])).trim() || (await run('dpkg-query', ['-W', '-f=${Version}', 'libwebp6'])).trim();
    return { version: out.split('\n')[0] || '', swscale, webp };
}

// Лежит ли временная папка на tmpfs: по самой длинной точке монтирования, в которую она входит. null — /proc/mounts нет
async function tmpfsOf(dir, mountsFile = '/proc/mounts') {
    const text = await fsp.readFile(mountsFile, 'utf8').catch(() => null);
    if (text === null) return null;
    let best = null;
    for (const line of text.split('\n')) {
        const [, point, type] = line.split(' ');
        if (!point) continue;
        const p = point.replace(/\\(\d{3})/g, (m, o) => String.fromCharCode(parseInt(o, 8)));
        if ((dir === p || dir.startsWith(p.endsWith('/') ? p : `${p}/`)) && (!best || p.length >= best.point.length)) best = { point: p, type };
    }
    return best ? best.type === 'tmpfs' : null;
}

// Расширение по первым байтам: ffmpeg читает файл, а тип кадра у сервера и помощника должен определяться одинаково
function sniff(b) {
    if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
    if (b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'png';
    if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
    if (b.toString('latin1', 0, 3) === 'GIF') return 'gif';
    if (b.toString('latin1', 0, 2) === 'BM') return 'bmp';
    return 'img';
}

class Retry extends Error {}   // нужен новый hello: сервер ответил «устарел», «пауза», «не тот ключ»
class Gone extends Error {}    // кадр брошен без ответа: аренды нет или сервер выключил склейку

function start(options = {}) {
    const settings = { ...fromEnv(), ...options.settings };
    const log = options.log || ((msg) => console.log(`${NAME} ${msg}`));
    const timing = { ...TIMING, ...options.timing };
    const key = protocol.parseKey(settings.key);
    if (!settings.url || !key) {
        log(!settings.url ? 'не задан адрес сервера: MIMIKIN_URL' : 'ключ помощника не задан или написан неверно: MIMIKIN_HELPER=mh1.…');
        const e = new Error('config');
        e.config = true;
        throw e;
    }
    if (settings.epWrong) log('MIMIKIN_HELPER_EP: допустимо cuda или cpu, считаю на процессоре');
    const now = options.now || Date.now;
    const composeJob = options.composeJob || realComposeJob;
    const memBytes = () => settings.composeMemMb * 1024 * 1024;

    // Модели и версии: из кода сервисов, а не от сервера
    const tags = require('../services/galleryTags.js');
    const vision = require('../services/galleryVision.js');
    const faces = require('../services/galleryFaces.js');
    const { FFMPEG_ONE } = require('../services/galleryModels.js');
    const specs = options.specs || [vision.MODEL, tags.FILES.model, tags.FILES.tags, faces.FILES.model].map((s) => ({ name: s.name, sha256: s.sha256, size: s.size }));
    const versions = options.versions || protocol.versionsOf({ tags, vision, faces });
    const prepCode = options.prepCode || protocol.prepCode({ tags, vision, faces, ffmpegOne: FFMPEG_ONE });
    const app = options.app || require('../../package.json').version;

    const cores = os.availableParallelism();
    const pool = new ModelPool({
        settings, childFile: options.childFile, childEnv: options.childEnv, log, cores, cpuProcs: cpuProcs(cores),
        jobMs: options.jobMs, restartMs: options.restartMs,
        onDevice: (proc, device) => {
            deviceChanged = true;
            if (device.ep === 'cuda') return log(`видеокарта открыта (${proc.name})`);
            // CUDA не открылась: причину пишем один раз, а не при каждом перезапуске процесса после простоя
            if (proc.ep === 'cuda' && device.reason && !fellBack) { fellBack = true; log(`видеокарта не открылась, считаю на процессоре: ${device.reason}`); }
            else if (proc.ep !== 'cuda') log(`считаю на процессоре (${proc.name})`);
        },
    });

    const stopper = new AbortController();
    let stopping = false;
    let skew = 0;                  // серверное время минус своё, мс: часы ПК после сна бывают позади на минуты
    let deviceChanged = false;
    let fellBack = false;
    let tmpDir = '';
    let tmpfs = null;
    let ffmpeg = { version: '', swscale: '', webp: '' };
    let hello = null;              // последний удачный ответ hello
    let first = true;
    let seq = 0;
    const leases = new Map();
    const queue = [];              // кадры, ждущие подготовки: { lease, job, bytes }
    let inflight = 0;
    const done = [];               // времена готовых кадров за минуту: скорость
    // Склейка кадров: задания type 'frame' ждут свободного места склейки отдельно от моделей, чтобы кадры разбора шли, пока
    // ffmpeg занят склейками (и наоборот)
    const composeQueue = [];
    let composing = 0;
    let costUse = 0;               // сколько памяти ffmpeg занято сейчас (оценки cost из заданий)
    let composeOn = false;         // сервер включил склейку в hello (и мы её просили)
    let composeOff = false;        // сервер ответил 409 compose-off: склейки нет до нового hello
    let composeNote = '';          // последняя строка журнала про склейку: не повторять её при каждом hello
    let rateWait = 0;              // пауза после подписанного 429 на кадр, растёт вдвое
    let maxBody = protocol.MAX_FRAME_BYTES + protocol.MAX_THUMB_BYTES + 8;
    const composedAt = [];         // времена склеенных кадров за минуту
    let cache = null;
    const waiters = new Set();
    const stats = { frames: 0, errors: 0, leases: 0, late: 0, rejected: 0, composed: 0 };
    let progressAt = now();

    const wake = () => { for (const w of [...waiters]) w(); };
    const sleep = (ms) => new Promise((resolve) => {
        if (stopping) return resolve();
        const t = setTimeout(done_, ms);
        function done_() { clearTimeout(t); stopper.signal.removeEventListener('abort', done_); resolve(); }
        stopper.signal.addEventListener('abort', done_);
    });
    // Ждать, пока cond() станет истинным (wake() зовут при каждом сдвиге) или помощника остановят
    const until = async (cond) => {
        while (!stopping && !cond()) {
            await new Promise((resolve) => {
                const w = () => { waiters.delete(w); stopper.signal.removeEventListener('abort', w); resolve(); };
                waiters.add(w);
                stopper.signal.addEventListener('abort', w);
            });
        }
    };

    // --- обмен с сервером ---

    // Тело ответа целиком. Обрыв — только если байты не шли bodyIdleMs: аренда с картинками слоёв бывает в десятки мегабайт, а сеть
    // у помощника бывает и в 1–5 Мбит/с; общий срок на всё тело её не пропустил бы
    async function readBody(res, ac, idleMs) {
        if (!res.body) return Buffer.alloc(0);
        const reader = res.body.getReader();
        const parts = [];
        let timer = null;
        let idle = false;
        const arm = () => { clearTimeout(timer); timer = setTimeout(() => { idle = true; ac.abort(); }, idleMs); };
        try {
            arm();
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                parts.push(value);
                arm();
            }
        } catch (e) {
            if (idle) throw Object.assign(new Error(`сервер молчит ${Math.round(idleMs / 1000)} с при передаче ответа`), { net: true });
            throw e;
        } finally {
            clearTimeout(timer);
        }
        return Buffer.concat(parts);
    }

    // Подписанный запрос. { status, headers, json, body, lease }: ответ проверен по подписи сервера (кроме моделей).
    // raw — готовые байты тела (кадр для сервера): они идут как octet-stream, а подписывается их sha256 из заголовка, который сервер
    // проверяет ещё до чтения тела. timeoutMs — до заголовков ответа
    async function call(method, route, payload, { timeoutMs = 35 * 1000, frame = false, raw = null } = {}) {
        const body = raw || (payload === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(payload)));
        const time = String(now() + skew);
        const nonce = crypto.randomBytes(12).toString('hex');
        const bodySha256 = raw ? sha256(raw) : null;
        const headers = {
            [protocol.HEADERS.helper]: key.id, [protocol.HEADERS.time]: time, [protocol.HEADERS.nonce]: nonce,
            [protocol.HEADERS.sign]: protocol.signRequest(key.secret, { method, path: route, time, nonce, body, bodySha256 }),
        };
        if (raw) { headers['content-type'] = 'application/octet-stream'; headers['x-mimikin-body-sha256'] = bodySha256; }
        else if (body.length) headers['content-type'] = 'application/json';
        const ac = new AbortController();
        const headTimer = setTimeout(() => ac.abort(new Error(`сервер не ответил за ${Math.round(timeoutMs / 1000)} с`)), timeoutMs);
        let res;
        try {
            res = await fetch(settings.url + route, {
                method, headers, body: body.length ? body : undefined, redirect: 'error',
                signal: AbortSignal.any([ac.signal, stopper.signal]),
            });
        } finally {
            clearTimeout(headTimer);
        }
        const buf = await readBody(res, ac, timing.bodyIdleMs);
        const rsign = res.headers.get(protocol.HEADERS.sign);
        const rtime = res.headers.get(protocol.HEADERS.time);
        // Прокси перед сервером отвечает на слишком большой кадр без подписи: повтор ничего не изменит
        if ((!rsign || !rtime) && raw && res.status === 413) throw Object.assign(new Error('413 без подписи сервера (прокси не пускает такое тело)'), { status: 413, unsigned: true });
        if (!rsign || !rtime) throw Object.assign(new Error(`ответ без подписи сервера (HTTP ${res.status})`), { net: true });
        let lease = null;
        let signed = buf;
        if (frame && res.status === 200) {
            lease = parseLease(buf);
            if (!lease) throw Object.assign(new Error('ответ аренды не разобрать'), { net: true });
            signed = lease.json;
        }
        const want = protocol.signResponse(key.secret, { nonce, time: rtime, status: res.status, body: signed });
        if (!protocol.same(want, rsign)) throw Object.assign(new Error('подпись ответа сервера не сошлась: это не тот сервер или ответ подменён'), { forged: true });
        skew = Number(rtime) - now();
        let json = null;
        if (!lease && buf.length) { try { json = JSON.parse(buf.toString('utf8')); } catch { /* не JSON */ } }
        return { status: res.status, headers: res.headers, json, lease };
    }

    // Модель с докачкой: не подписывается (378 МБ заранее не подписать), сверяется по sha256 из кода
    const getModel = (name, from, signal) => {
        const route = `/api/helper/models/${encodeURIComponent(name)}`;
        const time = String(now() + skew);
        const nonce = crypto.randomBytes(12).toString('hex');
        const headers = {
            [protocol.HEADERS.helper]: key.id, [protocol.HEADERS.time]: time, [protocol.HEADERS.nonce]: nonce,
            [protocol.HEADERS.sign]: protocol.signRequest(key.secret, { method: 'GET', path: route, time, nonce, body: '' }),
        };
        if (from) headers.range = `bytes=${from}-`;
        return fetch(settings.url + route, { headers, signal: AbortSignal.any([signal, stopper.signal]), redirect: 'error' });
    };

    const deviceName = async () => {
        const d = pool.device;
        if (d.ep === 'cuda') return (await run('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader'])).split('\n')[0].trim() || 'NVIDIA GPU';
        return `CPU, ${cores} threads`;
    };

    // --- склейка кадров: что помощник умеет и что сказал сервер ---

    // Почему склейки у помощника нет самого по себе (пусто — можно просить у сервера)
    const composeLocal = () => {
        if (!settings.compose) return 'отключена (MIMIKIN_HELPER_COMPOSE=0)';
        if (!ffmpeg.version) return 'ffmpeg не найден';
        if (!cache) return settings.cacheMb ? 'нет tmpfs для кэша картинок (добавьте в команду --tmpfs /tmp)' : 'кэш картинок выключен (MIMIKIN_HELPER_CACHE_MB=0)';
        return '';
    };
    // caps в hello и в каждой аренде: после перезапуска сервера доска пустая, а hello не повторяется, и ворота склейки решаются заново
    const capsBody = () => ({
        compose: { v: protocol.COMPOSE_CAP, code: sceneCompose.CODE, slots: settings.compose, cacheMb: Math.floor(cache.limit / (1024 * 1024)), memMb: settings.composeMemMb },
        ffmpeg, arch: os.arch(),
    });
    const COMPOSE_WHY = { code: 'код склейки другой, обновите помощника', ffmpeg: 'ffmpeg не такой, как у сервера', mismatch: 'кадры помощника не сошлись с серверными' };
    // Ответ hello про склейку. Одна строка в журнал, и только когда она изменилась (hello повторяется)
    function composeHello(why, h) {
        const c = h?.compose;
        composeOff = false;
        composeOn = !why && c?.on === true;
        if (composeOn && Number.isInteger(c.maxBody)) maxBody = c.maxBody;
        let line;
        if (why) line = `склейка кадров: выключена: ${why}`;
        else if (!c) line = 'склейка кадров: выключена: сервер её не знает, обновите сервер';
        else if (c.on) line = 'склейка кадров: включена';
        else line = `склейка кадров: выключена: ${COMPOSE_WHY[c.reason] || c.reason || 'сервер не разрешил'}`;
        if (line !== composeNote) { composeNote = line; log(line); }
    }

    // hello до тех пор, пока сервер не ответит 200. Остальные ответы — понятная строка в журнале и ожидание, а не выход
    async function connect() {
        let backoff = timing.backoffMs;
        let clockTries = 0;
        while (!stopping) {
            try {
                const body = {
                    protocol: protocol.HELPER_PROTOCOL, app, models: versions, prepCode, ffmpeg, tmpfs,
                    device: await deviceName(), ep: pool.device.ep, threads: cores,
                };
                // Без склейки (выключена, нет tmpfs) в hello нет ни caps, ни arch: сервер видит то же, что и раньше
                const why = composeLocal();
                if (!why) { const c = capsBody(); body.caps = { compose: c.compose }; body.arch = c.arch; }
                const r = await call('POST', '/api/helper/hello', body);
                const reason = r.json?.reason;
                if (r.status === 200) { hello = r.json; clockTries = 0; composeHello(why, r.json); return r.json; }
                if (r.status === 401 && reason === 'clock' && clockTries++ < timing.clockTries) {
                    log(`часы расходятся с сервером на ${Math.round(skew / 1000)} с, поправляю`);
                    continue;
                }
                if (r.status === 409) {
                    log(`помощник и сервер не совпали (${reason}): ${reason === 'server-old' ? 'обновите сервер' : 'обновите помощника'}${r.json?.update ? `. Команда: ${r.json.update}` : ''}`);
                    await sleep(timing.oldMs);
                } else if (r.status === 423) {
                    log(reason === 'analysis-off' ? 'на сервере разбор выключен, жду' : 'помощник на паузе (кнопка в «Настройках» сервера), жду');
                    await sleep(timing.pausedMs);
                } else if (r.status === 403) {
                    log(`сервер не пускает с этого адреса (${reason}), проверьте сеть`);
                    await sleep(timing.oldMs);
                } else if (r.status === 401) {
                    log('ключ не принят: его отозвали или заменили. Нужна новая команда в «Настройках» сервера');
                    await sleep(backoff);
                    backoff = Math.min(backoff * 2, timing.backoffMaxMs);
                } else {
                    throw new Error(`HTTP ${r.status}`);
                }
            } catch (e) {
                if (stopping) return null;
                log(`сервер недоступен: ${brief(e)}; повторю через ${Math.round(backoff / 1000)} с`);
                await sleep(backoff);
                backoff = Math.min(backoff * 2, timing.backoffMaxMs);
            }
        }
        return null;
    }

    // Модели: сервер должен называть те же суммы, что зашиты в код; потом скачать недостающее. /models не на запись — ждём
    async function models(h) {
        while (!stopping) {
            try {
                for (const spec of specs) {
                    const theirs = (h.models || []).find((m) => m.name === spec.name);
                    if (h.models && (!theirs || theirs.sha256 !== spec.sha256)) throw new ModelsError(`сервер называет другую модель ${spec.name}`, 'differ');
                }
                await ensureModels({ dir: settings.modelsDir, specs, get: getModel, log, stallMs: options.stallMs });
                return true;
            } catch (e) {
                if (stopping) return false;
                if (e.kind === 'readonly') log(`${e.message}. Проверю снова через ${Math.round(timing.modelsMs / 60000)} мин`);
                else if (e.kind === 'differ') { log(`${e.message}: нужен другой помощник или другой сервер`); }
                else if (e.kind === 'sha') log(`${e.message}. Проверю снова через ${Math.round(timing.modelsMs / 60000)} мин`);
                else { log(`модели не скачались: ${brief(e)}; продолжу с места через ${Math.round(timing.backoffMs / 1000)} с`); await sleep(timing.backoffMs); continue; }
                await sleep(timing.modelsMs);
            }
        }
        return false;
    }

    // --- кадры ---

    const rate = () => {
        const cut = now() - 60 * 1000;
        while (done.length && done[0] < cut) done.shift();
        return done.length / 60;
    };
    const nextMax = () => {
        if (first) return timing.firstLease;
        const cap = Math.min(protocol.MAX_LEASE, hello?.lease?.max || protocol.MAX_LEASE);
        return Math.max(timing.firstLease, Math.min(cap, Math.ceil(rate() * timing.targetSeconds)));
    };
    const slots = () => Math.max(settings.prep, pool.slots);

    // own — файлы миниатюры и кадра, склеенные здесь же и уже отданные серверу: модели считают на них, то есть ровно на тех байтах,
    // что ушли (векторы и теги — на миниатюре, как у сервера, лица — на кадре)
    async function compute(job, bytes, own = null) {
        const file = own ? null : path.join(tmpDir, `f${++seq}.${sniff(bytes)}`);
        if (file) await fsp.writeFile(file, bytes);
        const thumbFile = own ? own.thumbFile : file;
        const frameFile = own ? own.frameFile : file;
        try {
            const out = {};
            const tasks = [];
            for (const kind of job.kinds) {
                if (kind === 'embeds') tasks.push(pool.run('embed', { file: thumbFile }).then((r) => { out.embeds = protocol.encodeFloats(r.embed); }));
                else if (kind === 'tags') tasks.push(pool.run('tags', { file: thumbFile }).then((r) => { out.tags = protocol.encodePairs(r.raw.kept); }));
                else if (kind === 'faces') {
                    tasks.push(pool.run('faces', { file: frameFile, w: job.w, h: job.h }).then((r) => {
                        out.faces = r.rows.map((x) => ({ box: x.box, tags: protocol.encodePairs(x.kept), rating: protocol.encodeFloats(x.rating), luma: x.luma }));
                    }));
                } else throw new FrameError('model', 'неизвестный вид');
            }
            await Promise.all(tasks);
            return out;
        } finally {
            if (file) await fsp.rm(file, { force: true });
        }
    }

    // Время по стене: кадры одной аренды идут параллельно, и сумма их времён была бы задержкой, а не скоростью
    function begin(f) {
        if (f.counted) return;
        f.counted = true;
        if (!f.lease.active++) f.lease.since = now();
    }

    // Кадр закончен: result — ответ по нему или null (рецепт, у которого нужен только сам кадр, и брошенный из-за compose-off)
    function settle(f, result) {
        const { lease } = f;
        f.bytes = null;
        if (f.counted && !--lease.active) lease.took += now() - lease.since;
        lease.finished++;
        stats.frames++;
        done.push(now());
        if (lease.dead) return;
        if (result) lease.results.push(result);
        if (lease.finished >= lease.total) {
            // Аренда, где остались только кадры без чисел, закрыта загрузкой кадра: пустая последняя часть получила бы 410
            // Часть ещё в пути — закроет она сама (send): не дойдёт — её ответы вернутся в results, а закрытая аренда их бы выбросила
            if (lease.results.length) send(lease); else if (!lease.sending) close(lease, false);
        } else if (lease.results.length >= timing.partMax) send(lease);
        else if (lease.results.length && !lease.partTimer) lease.partTimer = setTimeout(() => send(lease), timing.partMs);
    }

    const failed = (e) => {
        stats.errors++;
        // Причину пишем и у FrameError: в модельном процессе из пути уже вычищено всё лишнее
        log(`кадр не посчитан (${e instanceof FrameError ? e.kind : 'model'}): ${brief(e)}`);
        return e instanceof FrameError ? e.kind : 'model';
    };

    async function runFrame(f) {
        const { lease, job } = f;
        if (lease.dead) { await rmOwn(f); return; }
        begin(f);
        let result;
        try {
            if (!f.own && sha256(f.bytes) !== job.sha256) throw new FrameError('decode', 'вход не сошёлся с шапкой');
            result = { n: job.n, ...(await compute(job, f.bytes, f.own)) };
        } catch (e) {
            result = { n: job.n, error: failed(e) };
        }
        await rmOwn(f);
        settle(f, result);
    }

    const rmOwn = async (f) => {
        const own = f.own;
        f.own = null;
        if (own) await Promise.all([own.thumbFile, own.frameFile].map((x) => fsp.rm(x, { force: true })));
    };

    // --- склейка кадров по рецепту ---

    // Загрузить кадр и миниатюру. Возвращает при 200. Повторы через 1, 2 и 4 с; подписанный 429 — растущая пауза (счёт у сервера
    // свой, кадры идут пачками); 404/410 — аренды нет, 409 compose-off — склейка выключена. Остальное — FrameError('compose')
    async function upload(f, body) {
        const { lease, job } = f;
        const route = `/api/helper/lease/${lease.id}/frame/${job.n}`;
        const pauses = timing.uploadRetryMs;
        for (let attempt = 0, limited = 0; ; ) {
            let r;
            try {
                r = await call('POST', route, undefined, { raw: body, timeoutMs: timing.uploadMs });
            } catch (e) {
                if (stopping) throw new FrameError('compose', 'остановка');
                if (e.forged || e.unsigned) throw new FrameError('compose', e.message);
                if (attempt >= pauses.length) throw new FrameError('compose', `загрузка кадра не дошла: ${brief(e)}`);
                await sleep(pauses[attempt++]);
                continue;
            }
            if (r.status === 200) { rateWait = 0; if (r.json?.late) stats.late++; return; }
            if (r.status === 404 || r.status === 410) { log(`аренда закрыта сервером (${r.status}), беру новую`); close(lease, true); throw new Gone(); }
            if (r.status === 409 && r.json?.reason === 'compose-off') {
                if (!composeOff) log('сервер выключил склейку кадров у этого помощника: дальше только модели');
                composeOff = true;
                throw new Gone();
            }
            if (r.status === 429) {
                rateWait = Math.min(Math.max(rateWait * 2, timing.ratePauseMs), timing.rateMaxMs);
                if (++limited > 8) throw new FrameError('compose', 'сервер всё время просит не частить (429)');
                await sleep(rateWait);
                continue;
            }
            if ([400, 413, 507].includes(r.status) || (r.status === 500 && r.json?.reason === 'write')) throw new FrameError('compose', `сервер не принял кадр: HTTP ${r.status} ${r.json?.reason || ''}${r.json?.what ? ` (${r.json.what})` : ''}`);
            if (attempt >= pauses.length) throw new FrameError('compose', `сервер не принял кадр: HTTP ${r.status}`);
            await sleep(pauses[attempt++]);
        }
    }

    // Кадр из задания type 'frame': склеить, отдать серверу, потом (если нужны числа) — на модели, тем же файлам
    async function composeFrame(f) {
        const { lease, job } = f;
        if (lease.dead) return;
        begin(f);
        let result = null;
        let own = null;
        try {
            if (composeOff) throw new Gone();
            if (f.bytes.length) throw new FrameError('compose', 'у задания-рецепта есть вход');
            const made = await composeJob(job, { cache, dir: tmpDir, seq: ++seq, timeoutMs: timing.composeMs, signal: stopper.signal });
            own = { thumbFile: made.thumbFile, frameFile: made.frameFile };
            const body = protocol.packFrame(made.thumb, made.frame);
            if (body.length > maxBody) throw new FrameError('compose', 'кадр больше предела сервера');
            await upload(f, body);
            stats.composed++;
            composedAt.push(now());
            // Числа нужны — кадр идёт в очередь моделей первым: файлы уже лежат
            if (job.kinds.length && !lease.dead) { f.own = own; queue.unshift(f); return; }
        } catch (e) {
            if (!(e instanceof Gone) && !stopping) result = { n: job.n, error: failed(e) };
        }
        if (own) await Promise.all([own.thumbFile, own.frameFile].map((x) => fsp.rm(x, { force: true })));
        settle(f, result);
    }

    function pump() {
        while (!stopping && inflight < slots() && queue.length) {
            const f = queue.shift();
            inflight++;
            runFrame(f).catch((e) => log(`кадр: ${brief(e)}`)).finally(() => { inflight--; pump(); wake(); });
        }
        pumpCompose();
    }

    // У склейки свои места и бюджет памяти ffmpeg: тяжёлые кадры (по cost из задания) не склеиваются все разом. Тяжелее всего бюджета
    // — идёт один, когда ничего больше не занято
    function pumpCompose() {
        while (!stopping && composing < settings.compose && composeQueue.length) {
            const at = composeQueue.findIndex((f) => !costUse || costUse + (f.job.compose?.cost || 0) <= memBytes());
            if (at < 0) break;
            const [f] = composeQueue.splice(at, 1);
            const cost = f.job.compose?.cost || 0;
            composing++;
            costUse += cost;
            composeFrame(f).catch((e) => log(`кадр: ${brief(e)}`)).finally(() => { composing--; costUse -= cost; pump(); wake(); });
        }
    }

    // Часть ответов (и пустая: она продлевает аренду). Части одной аренды идут по очереди
    function send(lease, { final = false } = {}) {
        clearTimeout(lease.partTimer);
        lease.partTimer = null;
        lease.chain = lease.chain.then(async () => {
            if (lease.dead) return;
            // Сервер просил не частить (429): ждём срока, ответы копятся
            if (!final && now() < lease.retryAt) { lease.partTimer = setTimeout(() => send(lease), lease.retryAt - now()); return; }
            const results = lease.results.splice(0);
            lease.sending = true;
            const took = lease.took;
            lease.took = 0;
            try {
                const r = await call('POST', `/api/helper/lease/${lease.id}/results`, { versions: { ...versions, prepCode }, results, took }, { timeoutMs: 30 * 1000 });
                if (r.status === 200) {
                    lease.sentAt = now();
                    lease.pause = 0;
                    if (r.json) { stats.late += r.json.late || 0; stats.rejected += (r.json.rejected || []).length; }
                    return;
                }
                // 404/410: аренды нет (истекла, сервер перезапущен, остановили разбор) — пачку бросаем и берём новую
                if (r.status === 404 || r.status === 410) { log(`аренда закрыта сервером (${r.status}), беру новую`); close(lease, true); return; }
                // 409 (сервер зовёт обновиться) и 413 (части не влезают): повтор ничего не изменит — пачку бросаем, один раз пишем.
                // Сервер вернёт кадры себе, когда аренда истечёт; новый hello скажет, что делать дальше
                if (r.status === 409 || r.status === 413) {
                    log(r.status === 409 ? 'сервер считает помощника устаревшим: аренду закрываю, обновите помощника (новая команда в настройках)' : 'ответы не влезли в предел сервера (413): аренду закрываю');
                    close(lease, true);
                    return;
                }
                if (r.status === 429) {
                    lease.pause = Math.min(Math.max(lease.pause * 2, 2000), 60 * 1000);
                    lease.retryAt = now() + lease.pause;
                    if (!lease.noted) { lease.noted = true; log('сервер просит не частить (429): делаю паузу, она растёт'); }
                }
                throw new Error(`HTTP ${r.status}`);
            } catch (e) {
                if (stopping && !final) return;
                // Не дошло: ответы остаются и уйдут со следующей частью
                lease.results.unshift(...results);
                lease.took += took;
                if (!stopping && now() >= lease.retryAt) log(`ответы не дошли: ${brief(e)}`);
            } finally {
                lease.sending = false;
                if (!lease.dead && lease.finished >= lease.total && !lease.results.length) close(lease, false);
            }
        });
        return lease.chain;
    }

    function close(lease, dead) {
        clearInterval(lease.hb);
        clearTimeout(lease.partTimer);
        lease.dead = dead || lease.dead;
        leases.delete(lease.id);
        cache?.unpin(`lease ${lease.id}`);
        if (dead) for (const list of [queue, composeQueue]) for (let i = list.length - 1; i >= 0; i--) if (list[i].lease === lease) { rmOwn(list[i]).catch(() => {}); list.splice(i, 1); }
        wake();
    }

    async function addLease(parsed) {
        const { head, inputs, blobs } = parsed;
        const lease = { id: head.lease, ttl: head.ttl, total: head.jobs.length, finished: 0, results: [], took: 0, active: 0, since: 0, dead: false, pause: 0, retryAt: 0, noted: false, chain: Promise.resolve(), sentAt: now() };
        // Пустая часть раз в heartbeatMs (раньше, если TTL короткий), пока что-то не отдано
        const hb = Math.max(50, Math.min(timing.heartbeatMs, (head.ttl || 60000) / 3));
        lease.hb = setInterval(() => { if (now() - lease.sentAt >= hb * 0.9) send(lease); }, Math.max(25, hb / 3));
        leases.set(lease.id, lease);
        stats.leases++;
        // Картинки слоёв: закрепить, что нужно заданиям этой аренды, и положить новые в кэш. Задания встают в очередь после этого
        if (cache && (blobs.length || head.jobs.some((j) => j.type === 'frame'))) {
            cache.pin(`lease ${lease.id}`, head.jobs.flatMap((j) => (j.type === 'frame' ? (j.compose?.layers || []).map((l) => l.s) : [])));
            for (const [i, meta] of (head.blobs || []).entries()) {
                if (!(await cache.put(meta.sha256, blobs[i]))) log('картинка слоя не легла в кэш: такие кадры вернутся к серверу');
            }
        }
        // Сервер прислал рецепты — он склейку снова разрешает (перезапуск, новая версия): прежний compose-off не в силе
        if (head.jobs.some((j) => j.type === 'frame')) composeOff = false;
        head.jobs.forEach((job, i) => (job.type === 'frame' ? composeQueue : queue).push({ lease, job, bytes: inputs[i] }));
        if (!lease.total) close(lease, false);
        pump();
    }

    // Цикл аренд. Выходит с Retry, если нужен новый hello
    async function leaseLoop() {
        let backoff = timing.backoffMs;
        const modelKinds = (hello.kinds || ['embeds', 'tags', 'faces']).filter((k) => ['embeds', 'tags', 'faces'].includes(k));
        while (!stopping) {
            // Не больше двух открытых аренд, и новую берём, когда прежняя почти разобрана
            await until(() => leases.size < 2 && queue.length < slots() && composeQueue.length < Math.max(2, settings.compose));
            if (stopping) break;
            const t0 = now();
            // caps шлём, пока склейка возможна у нас самих: решает сервер (ворота в каждой аренде). Сервер, что обновился после hello,
            // иначе так и остался бы без склейки до перезапуска помощника, а старый сервер лишнее просто не читает
            const withCompose = !composeLocal();
            try {
                const request = { max: nextMax(), kinds: withCompose ? [...modelKinds, 'compose'] : modelKinds, waitMs: timing.waitMs, versions: { ...versions, prepCode, ...(withCompose ? { compose: sceneCompose.CODE } : {}) } };
                if (withCompose) {
                    request.caps = capsBody();
                    // Названное в have закрепляем до разбора ответа: блобы этой же аренды не должны вытеснить то, на что сервер рассчитывает
                    const have = cache.have(protocol.HAVE_MAX);
                    if (have.length) { request.have = protocol.encodeHave(have); cache.pin('request', have); }
                }
                const r = await call('POST', '/api/helper/lease', request, { timeoutMs: timing.waitMs + 15 * 1000, frame: true });
                backoff = timing.backoffMs;
                if (r.status === 200) { first = false; await addLease(r.lease); continue; }
                if (r.status === 204) { if (now() - t0 < timing.emptyMs) await sleep(timing.emptyMs - (now() - t0)); continue; }
                if ([401, 403, 409, 423].includes(r.status)) {
                    // 401 clock: поправка уже взята из ответа, спросим ещё раз; остальное разберёт hello
                    if (r.status === 401 && r.json?.reason === 'clock') continue;
                    throw new Retry(r.status);
                }
                throw new Error(`HTTP ${r.status}`);
            } catch (e) {
                if (stopping || e instanceof Retry) { if (e instanceof Retry) throw e; break; }
                if (e.forged) { log(`${e.message}; ничего не беру`); throw new Retry('forged'); }
                log(`аренда не получена: ${brief(e)}; повторю через ${Math.round(backoff / 1000)} с`);
                await sleep(backoff);
                backoff = Math.min(backoff * 2, timing.backoffMaxMs);
            } finally {
                cache?.unpin('request');
            }
        }
    }

    // Раз в минуту — числа (журнал без картинок и без имён)
    const report = setInterval(() => {
        const n = done.length;
        const cut = now() - 60 * 1000;
        while (composedAt.length && composedAt[0] < cut) composedAt.shift();
        if (n || now() - progressAt > 10 * 60 * 1000) { log(`за минуту кадров: ${n}${composeOn || stats.composed ? `, склеено: ${composedAt.length}` : ''}, ошибок всего: ${stats.errors}, позже срока: ${stats.late}, отклонено: ${stats.rejected}`); progressAt = now(); }
    }, 60 * 1000);
    report.unref?.();

    async function main() {
        tmpDir = path.join(options.tmpDir || os.tmpdir(), 'mimikin-helper');
        // Остатки прежнего запуска (упал на кадре) стираем: на диске, если /tmp не tmpfs, им лежать нельзя
        await fsp.rm(tmpDir, { recursive: true, force: true });
        await fsp.mkdir(tmpDir, { recursive: true });
        tmpfs = await tmpfsOf(await fsp.realpath(tmpDir), options.mountsFile);
        if (tmpfs === false) log('/tmp не в памяти: картинки временно ложатся на диск. Добавьте в команду --tmpfs /tmp');
        ffmpeg = options.ffmpeg || await ffmpegInfo();
        // Кэш картинок слоёв — только в tmpfs (в памяти): на диске держать гигабайт чужих картинок помощник не должен
        if (tmpfs !== false && settings.cacheMb > 0) cache = new SourceCache({ dir: path.join(tmpDir, 'src'), limitBytes: settings.cacheMb * 1024 * 1024 });
        log(`запуск: ${settings.ep === 'cuda' ? 'видеокарта' : 'процессор'}, ${cores} потоков, сервер ${new URL(settings.url).host}`);
        while (!stopping) {
            const h = await connect();
            if (!h) break;
            if (!(await models(h))) break;
            // Видеокарта открывается (или нет) при первом запуске процесса: сообщаем серверу, на чём считаем
            deviceChanged = false;
            await pool.warm();
            log(`на связи с сервером; считаю на: ${await deviceName()}`);
            try {
                if (deviceChanged) { await connect(); }
                await leaseLoop();
            } catch (e) {
                if (!(e instanceof Retry)) throw e;
                if (e.message !== 'forged') await sleep(timing.backoffMs);
            }
        }
    }

    const finished = main().catch((e) => { if (!stopping) log(`остановился: ${brief(e)}`); });

    // Остановка (SIGTERM): готовое отдаём, невыполненное возвращаем серверу, процессы моделей закрываем
    async function stop() {
        if (stopping) return finished;
        stopping = true;
        clearInterval(report);
        queue.length = 0;
        composeQueue.length = 0;
        const give = [...leases.values()].map(async (lease) => {
            clearInterval(lease.hb);
            clearTimeout(lease.partTimer);
            try {
                await Promise.race([
                    (async () => {
                        await lease.chain;
                        if (lease.results.length) await send(lease, { final: true });
                        await call('POST', `/api/helper/lease/${lease.id}/return`, {}, { timeoutMs: timing.stopMs });
                    })(),
                    new Promise((resolve) => setTimeout(resolve, timing.stopMs)),
                ]);
            } catch { /* сервер недоступен: аренда истечёт сама */ }
        });
        await Promise.all(give);
        stopper.abort();
        wake();
        await pool.stop();
        // Цикл аренд ещё может дописывать слои в src/ (addLease): стереть папку раньше — ENOTEMPTY. Ждём его выхода, но не дольше stopMs
        await Promise.race([finished, new Promise((resolve) => setTimeout(resolve, timing.stopMs).unref?.())]);
        await cache?.clear();
        await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
        log('остановлен');
        return finished;
    }

    return { stop, finished, state: () => ({ skew, device: pool.device, leases: leases.size, inflight, queued: queue.length, stats: { ...stats }, tmpfs, hello }), pool };
}

module.exports = { start, tmpfsOf, sniff, ffmpegInfo };

// Запуск самого помощника (в образе: node src/helper/main.js). SIGTERM и SIGINT возвращают аренды и выходят
if (require.main === module) {
    // --check: образ собран верно (модули грузятся, onnxruntime той версии, ffmpeg есть) — без сервера, моделей и видеокарты
    if (process.argv.includes('--check')) {
        require('./check.js').run().then((ok) => process.exit(ok ? 0 : 1));
        return;
    }
    let helper;
    try {
        helper = start();
    } catch (e) {
        if (e.config) process.exit(2);
        throw e;
    }
    const bye = () => helper.stop().then(() => process.exit(0));
    process.on('SIGTERM', bye);
    process.on('SIGINT', bye);
    helper.finished.then(() => process.exit(0));
}
