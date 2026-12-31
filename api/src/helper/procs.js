const path = require('path');
const { fork } = require('child_process');

// Процессы моделей помощника (modelProcess.js). Главный процесс onnxruntime в работу не берёт: в одном процессе он считает в одной
// нити, и прогоны всех моделей шли бы по очереди. С видеокартой — один процесс CUDA (WD и лица) и свои процессы CLIP на
// процессоре; без неё — N процессов WD по одному потоку, CLIP и лица — в первом из них. Простой — процесс завершается,
// упал — запускается снова при следующем кадре, а кадры, что считались в нём, получают ошибку 'model'

// Ошибка кадра для сервера: 'decode' — кадр не прочитался, 'model' — модель недоступна
class FrameError extends Error {
    constructor(kind, detail = '') {
        super(detail || kind);
        this.kind = kind;
    }
}

class ModelProcess {
    constructor({ name, ep, can, file, dir, idleMs, jobMs, restartMs, env, log, onDevice }) {
        Object.assign(this, { name, ep, can: new Set(can), file, dir, idleMs, jobMs, restartMs, log, onDevice });
        this.extraEnv = env || {};
        this.child = null;
        this.starting = null;
        this.jobs = new Map();
        this.seq = 0;
        this.crashedAt = 0;
        this.device = { ep: 'cpu', reason: '' };
    }

    get load() { return this.jobs.size; }

    async ensure() {
        // Помощник остановлен: кадр, который был в пути, следующим шагом не поднимает процесс заново (после stop процесс оставался жить)
        if (this.stopped) throw new FrameError('model', 'помощник останавливается');
        // Процесс как раз закрывают (простой): новый кадр ждёт, пока он выйдет, и запускает следующий, а не теряется в закрытом
        if (this.quitting && this.exited) await this.exited;
        if (this.child && !this.starting) return undefined;
        if (this.starting) return this.starting;
        this.starting = new Promise((resolve, reject) => {
            const wait = Math.max(0, this.crashedAt + this.restartMs - Date.now());
            setTimeout(() => {
                // Пока ждали паузу перед запуском, помощник остановили — не запускаем
                if (this.stopped) { this.starting = null; reject(new FrameError('model', 'помощник останавливается')); return; }
                // execArgv пустой: флаги родителя (--test, --watch) процессу моделей не нужны
                const child = fork(this.file, [], {
                    serialization: 'advanced', execArgv: [], stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
                    env: { ...process.env, ...this.extraEnv, MIMIKIN_CHILD_EP: this.ep, MIMIKIN_CHILD_DIR: this.dir, MIMIKIN_CHILD_IDLE_MS: String(this.idleMs) },
                });
                this.child = child;
                let ready = false;
                // Процесс поднялся, а «готов» не сказал (видеокарта зависла): срок тот же, что у кадра, иначе кадры ждали бы его вечно,
                // а аренды продлевались бы пустыми частями
                const late = setTimeout(() => { this.log(`процесс моделей ${this.name} не запустился за ${Math.round(this.jobMs / 1000)} с`); child.kill('SIGKILL'); }, this.jobMs);
                const gone = (why) => {
                    clearTimeout(late);
                    if (this.child !== child) return;
                    this.child = null;
                    if (!this.quitting) { this.crashedAt = Date.now(); this.log(`процесс моделей ${this.name} остановился (${why})`); }
                    this.quitting = false;
                    this.exitedDone?.();
                    this.failAll();
                    if (!ready) { this.starting = null; reject(new FrameError('model', 'процесс моделей не запустился')); }
                };
                child.on('message', (m) => {
                    if (m.type === 'ready') { ready = true; clearTimeout(late); this.setDevice(m.device); this.starting = null; resolve(); }
                    else if (m.type === 'device') this.setDevice(m.device);
                    else if (m.type === 'idle') { if (!this.jobs.size) this.quit(); }
                    else this.answer(m);
                });
                // Не создался вовсе (нет памяти) — события exit не будет
                child.on('error', (e) => { this.log(`процесс моделей ${this.name}: ${e.message}`); if (child.pid === undefined) gone('не создан'); });
                child.on('exit', (code, signal) => gone(signal || code));
            }, wait);
        });
        // Тому, кто не ждёт запуска, отказ не нужен как необработанный
        this.starting.catch(() => {});
        return this.starting;
    }

    setDevice(device) {
        const changed = device.ep !== this.device.ep || device.reason !== this.device.reason;
        this.device = device;
        if (changed) this.onDevice?.(this, device);
    }

    answer(m) {
        const job = this.jobs.get(m.id);
        if (!job) return;
        this.jobs.delete(m.id);
        clearTimeout(job.timer);
        if (m.ok) job.resolve(m.result); else job.reject(new FrameError(m.error === 'decode' ? 'decode' : 'model', m.detail));
    }

    failAll() {
        for (const job of this.jobs.values()) { clearTimeout(job.timer); job.reject(new FrameError('model', 'процесс моделей остановился')); }
        this.jobs.clear();
    }

    async call(op, payload) {
        await this.ensure();
        const child = this.child;
        if (!child) throw new FrameError('model', 'процесс моделей остановился');
        const id = ++this.seq;
        return new Promise((resolve, reject) => {
            // Не ответил за jobMs (CUDA компилирует ядра, зависший ffmpeg) — убираем процесс: все его кадры уйдут ошибкой
            const timer = setTimeout(() => { this.log(`процесс моделей ${this.name} не ответил за ${Math.round(this.jobMs / 1000)} с`); child.kill('SIGKILL'); }, this.jobMs);
            this.jobs.set(id, { resolve, reject, timer });
            child.send({ id, op, ...payload });
        });
    }

    quit() {
        if (!this.child) return;
        this.quitting = true;
        this.exited = new Promise((resolve) => { this.exitedDone = resolve; });
        this.child.send({ op: 'quit' });
    }

    stop() {
        this.stopped = true;
        if (!this.child) return Promise.resolve();
        const child = this.child;
        return new Promise((resolve) => {
            child.once('exit', resolve);
            this.quitting = true;
            this.exited = new Promise((done) => { this.exitedDone = done; });
            child.kill('SIGKILL');
        });
    }
}

// Набор процессов. plan — { ep, procs, cores } из settings.js
class ModelPool {
    constructor({ settings, childFile = path.join(__dirname, 'modelProcess.js'), childEnv, log, onDevice, jobMs = 5 * 60 * 1000, restartMs = 2000, cores, cpuProcs }) {
        const common = { file: childFile, dir: settings.modelsDir, idleMs: settings.idleMs, jobMs, restartMs, env: childEnv, log, onDevice };
        const list = [];
        if (settings.ep === 'cuda') {
            list.push(new ModelProcess({ ...common, name: 'cuda', ep: 'cuda', can: ['tags', 'faces'] }));
            const n = settings.procs || (cores >= 8 ? 2 : 1);
            for (let i = 0; i < n; i++) list.push(new ModelProcess({ ...common, name: `clip${i + 1}`, ep: 'cpu', can: ['embed'] }));
        } else {
            const n = settings.procs || cpuProcs;
            for (let i = 0; i < n; i++) list.push(new ModelProcess({ ...common, name: `wd${i + 1}`, ep: 'cpu', can: i === 0 ? ['tags', 'embed', 'faces'] : ['tags'] }));
        }
        this.list = list;
        this.settings = settings;
    }

    // Сколько кадров стоит держать в работе: каждому процессу моделей по кадру в работе и по кадру в подготовке
    get slots() { return this.list.length * 2; }

    // Кто сейчас считает как: 'cuda' только если все процессы видеокарты её открыли
    get device() {
        const gpu = this.list.filter((p) => p.ep === 'cuda');
        const bad = gpu.find((p) => p.device.ep !== 'cuda' && p.child);
        if (bad) return { ep: 'cpu', reason: bad.device.reason };
        return { ep: gpu.length ? 'cuda' : 'cpu', reason: '' };
    }

    // Самый свободный из тех, кто умеет op
    run(op, payload) {
        const able = this.list.filter((p) => p.can.has(op));
        if (!able.length) return Promise.reject(new FrameError('model', 'нет процесса для этой модели'));
        const proc = able.reduce((a, b) => (b.load < a.load ? b : a));
        return proc.call(op, payload);
    }

    // Первый запуск: узнать, открылась ли видеокарта, до hello с устройством
    warm() {
        return this.list[0].ensure().then(() => true, () => false);
    }

    stop() {
        return Promise.all(this.list.map((p) => p.stop()));
    }
}

module.exports = { ModelPool, ModelProcess, FrameError };
