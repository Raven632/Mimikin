const path = require('path');
const { Worker } = require('worker_threads');

// Сессии onnxruntime — в отдельной нити (galleryWorkerThread.js), одной на все модели: главный поток остаётся свободным
// для API и игр, пока модель считает. Две нити с onnxruntime в одном процессе его роняют, поэтому нить одна, а модели
// в ней идут по очереди (как и раньше в главном потоке). Снаружи сессия — как InferenceSession: inputNames,
// outputNames, run(feeds) → { имя: { data, dims, type } }, release(). Тензоры в feeds — ort.Tensor, строятся как раньше, а в
// нить уходят их данные. Нить живёт, пока жив процесс, и после закрытия последней сессии: остановка нити с onnxruntime
// роняет процесс («free(): invalid pointer»), а пустая нить стоит несколько мегабайт. Поэтому worker.unref() не вызываем
// сознательно: скрипт, который открыл модель, обязан кончаться process.exit() (как и с клиентом Redis). Память моделей отдаёт release()
let host = null;

class Host {
    constructor() {
        this.worker = new Worker(path.join(__dirname, 'galleryWorkerThread.js'));
        this.seq = 0;
        this.pending = new Map();
        this.sessions = new Set();
        this.worker.on('message', (m) => {
            const job = this.pending.get(m.id);
            if (!job) return;
            this.pending.delete(m.id);
            if (m.error) job.reject(new Error(m.error)); else job.resolve(m);
        });
        const die = (e) => {
            if (host === this) host = null;
            for (const s of this.sessions) s.dead = true;
            for (const job of this.pending.values()) job.reject(e instanceof Error ? e : new Error('нить моделей остановлена'));
            this.pending.clear();
        };
        this.worker.on('error', die);
        this.worker.on('exit', () => die());
    }

    send(msg) {
        const id = ++this.seq;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            this.worker.postMessage({ ...msg, id });
        });
    }
}

class WorkerSession {
    constructor(owner, sid, names) {
        this.owner = owner;
        this.sid = sid;
        this.inputNames = names.inputNames;
        this.outputNames = names.outputNames;
        // dead — нить умерла (упала, остановлена): ModelHolder такую сессию не отдаёт, откроет новую
        this.dead = false;
    }

    async run(feeds) {
        if (this.dead || this.owner.closing) throw new Error('нить моделей остановлена');
        const plain = Object.fromEntries(Object.entries(feeds).map(([k, t]) => [k, { type: t.type, data: t.data, dims: t.dims }]));
        return (await this.owner.send({ op: 'run', sid: this.sid, feeds: plain })).out;
    }

    // Закрыть сессию; прогон, который идёт, дойдёт до конца раньше (сообщения в нити идут по очереди)
    async release() {
        if (this.dead) return;
        this.dead = true;
        await this.owner.send({ op: 'release', sid: this.sid }).catch(() => {});
        this.owner.sessions.delete(this);
    }
}

let sids = 0;
// Настройки сессий по умолчанию (executionProviders и т. п.): помощник разбора с видеокартой ставит ['cuda', 'cpu'].
// Настройки самой модели (потоки) их перекрывают
let defaults = {};
const setSessionDefaults = (options) => { defaults = { ...options }; };

// Открыть модель в нити. Не открылась — ошибка с её текстом, как у InferenceSession.create
async function openSession(file, options) {
    const owner = host || (host = new Host());
    const sid = ++sids;
    const session = new WorkerSession(owner, sid, { inputNames: [], outputNames: [] });
    owner.sessions.add(session);
    try {
        const m = await owner.send({ op: 'open', sid, file, options: { ...defaults, ...options } });
        session.inputNames = m.inputNames;
        session.outputNames = m.outputNames;
        return session;
    } catch (e) {
        session.dead = true;
        owner.sessions.delete(session);
        throw e;
    }
}

// Сервер выключается: новых прогонов не берём, идущие ждём (до 4 с). Выйти из процесса посреди прогона onnxruntime в нити
// иногда значит «Aborted (core dumped)»
async function settle() {
    if (!host) return;
    host.closing = true;
    const end = Date.now() + 4000;
    while (host?.pending.size && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 20));
}

module.exports = { openSession, setSessionDefaults, WorkerSession, settle };
