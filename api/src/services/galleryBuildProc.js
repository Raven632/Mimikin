const path = require('path');
const os = require('os');
const fsp = require('fs/promises');
const { fork } = require('child_process');

// Хозяин процесса сборки оглавления галереи (образец — helper/procs.js). Разбор сцен большой игры держит поток 40–100 с, и пока
// он шёл в API, сервер не отвечал никому. Теперь считает отдельный процесс (galleryBuildChild.js), а API только переименовывает
// готовые файлы (commitIndex).
//   API → процесс: { op: 'build', id } | { op: 'stale', id } (подсчёт ничьих картинок, galleryStale.js)
//   процесс → API: { type: 'ready' } | { type: 'progress', done, total } | { type: 'done', … } | { type: 'error', message }
// Один процесс — одна сборка: запустился, собрал, вышел. Простоя нет: память возвращается сразу, а старых кэшей игры в процессе не
// остаётся (иначе forget() пришлось бы пересылать туда). Оглавление и склейки через IPC не идут — процесс кладёт их рядом как
// `*.next`, сообщения короче 2 КБ

// kind: 'start' (не прислал ready) | 'timeout' | 'oom' | 'crash' | 'error' (исключение в сборке) | 'stopped' (отмена, выключение)
class BuildError extends Error {
    constructor(kind, detail = '') {
        super(detail || kind);
        this.kind = kind;
    }
}

class BuildProcess {
    constructor({ dirs, op = 'build', file = path.join(__dirname, 'galleryBuildChild.js'), heapMb = 2048, nice = 10, startMs = 30e3, quietMs = 15 * 60e3, maxMs = 60 * 60e3, execArgv = [], env = {}, log = console.warn }) {
        Object.assign(this, { dirs, op, file, heapMb, nice, startMs, quietMs, maxMs, execArgv, extraEnv: env, log });
        this.current = null;   // { id, child, pid, killed, done, error }
        this.started = 0;      // сколько процессов запускали
        this.alive = 0;        // сколько живых сейчас: больше одного быть не должно
        this.peakAlive = 0;
        this.watchMessages = 0; // сообщений `watch:require` от процесса: env без WATCH_REPORT_DEPENDENCIES, их быть не должно
        this.stopped = false;
    }

    // Одна сборка: fork → ready → build → done/error → exit. Обещание решается на 'exit', поэтому следующий процесс рождается
    // только после выхода предыдущего. Результат — { ...done, pid }; сбой — BuildError
    build(id, job) {
        return new Promise((resolve, reject) => {
            if (this.stopped) { reject(new BuildError('stopped')); return; }
            const { gamesDir, mediaDir } = this.dirs();
            // env без WATCH_REPORT_DEPENDENCIES: при разработке (`node --watch`) процесс иначе слал бы API сообщение на каждый require
            const env = { ...process.env, ...this.extraEnv, MIMIKIN_BUILD_GAMES: gamesDir, MIMIKIN_BUILD_MEDIA: mediaDir, MIMIKIN_BUILD_NICE: String(this.nice) };
            delete env.WATCH_REPORT_DEPENDENCIES;
            // execArgv явный: по умолчанию fork берёт флаги родителя (при разработке — --watch, в тестах — --test)
            const child = fork(this.file, [], {
                execArgv: [`--max-old-space-size=${this.heapMb}`, ...this.execArgv], stdio: ['ignore', 'inherit', 'inherit', 'ipc'], detached: true, env,
            });
            const cur = { id, child, pid: child.pid, killed: '', done: null, error: null, heard: false };
            this.current = cur;
            this.started++;
            this.alive++;
            this.peakAlive = Math.max(this.peakAlive, this.alive);
            // Запасной путь приоритета без /proc (macOS): сам процесс ставит nice каждой нити
            try { if (child.pid) os.setPriority(child.pid, this.nice); } catch { /* не вышло — процесс поставит сам */ }
            let quietTimer = null;
            const kill = (kind) => { if (!cur.killed) { cur.killed = kind; this.kill(child); } };
            const startTimer = setTimeout(() => { this.log(`[Галерея] ${id}: процесс сборки не запустился за ${Math.round(this.startMs / 1000)} с`); kill('start'); }, this.startMs);
            const maxTimer = setTimeout(() => { this.log(`[Галерея] ${id}: сборка шла дольше ${Math.round(this.maxMs / 60e3)} мин`); kill('timeout'); }, this.maxMs);
            const hear = () => {
                if (!cur.heard) { cur.heard = true; clearTimeout(startTimer); }
                clearTimeout(quietTimer);
                quietTimer = setTimeout(() => { this.log(`[Галерея] ${id}: процесс сборки молчит ${Math.round(this.quietMs / 1000)} с`); kill('timeout'); }, this.quietMs);
            };
            child.on('message', (m) => {
                if (!m || typeof m !== 'object') return;
                if ('watch:require' in m) { this.watchMessages++; return; }
                hear();
                if (m.type === 'ready') child.send({ op: this.op, id });
                else if (m.type === 'progress') { if (job) { job.done = Number(m.done) || 0; job.total = Number(m.total) || 0; } }
                else if (m.type === 'done') cur.done = m;
                else if (m.type === 'error') cur.error = String(m.message || '').slice(0, 300);
                // остальное — не наше, молча пропускаем
            });
            child.on('error', (e) => {
                this.log(`[Галерея] ${id}: процесс сборки: ${String(e.message).replace(/\/\S+/g, '…')}`);
                // fork не удался (EAGAIN, EMFILE): процесса нет, 'exit' не придёт — без этого buildBusy не освободится никогда
                if (child.pid === undefined) finish(null, 'ERR_FORK');
            });
            let finished = false;
            const finish = async (code, signal) => {
                if (finished) return;
                finished = true;
                clearTimeout(startTimer); clearTimeout(maxTimer); clearTimeout(quietTimer);
                this.alive--;
                if (this.current === cur) this.current = null;
                // Если результат дошёл до отмены — всё равно не берём: отмена значит «игра сменилась или сервер выключается»
                if (cur.done && !cur.killed) { resolve({ ...cur.done, pid: cur.pid }); return; }
                // Недописанное и дописанное, но не принятое: убираем рядом лежащие `*.next` этого процесса (имена — из pid, не из сообщений)
                await this.sweep(id, cur.pid);
                if (cur.killed) reject(new BuildError(cur.killed));
                else if (cur.error) reject(new BuildError('error', cur.error));
                else if (!cur.heard && (signal === 'SIGABRT' || code === 134)) reject(new BuildError('oom', `${signal || code}`));   // куча кончилась ещё при запуске
                else if (!cur.heard) reject(new BuildError('start', `код ${code ?? signal}`));
                // V8 «Reached heap limit» даёт SIGABRT / 134; чужой SIGKILL — OOM-killer ядра
                else if (signal === 'SIGABRT' || code === 134 || signal === 'SIGKILL') reject(new BuildError('oom', `${signal || code}`));
                else reject(new BuildError('crash', `${signal || code}`));
            };
            child.on('exit', finish);
        });
    }

    async sweep(id, pid) {
        const { mediaDir } = this.dirs();
        for (const name of ['gallery.json', 'gallery-scenes.json', 'gallery-thumbs.json', 'gallery-moved.json']) await fsp.rm(path.join(mediaDir, id, `${name}.${pid}.next`), { force: true }).catch(() => {});
    }

    // SIGKILL группе: ffmpeg/ffprobe процесса умирают вместе с ним и не досчитывают свои до 10 с
    kill(child) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* уже вышел */ } }
    }

    // Текущая сборка этой игры (или любая, если id не дан) — отменить; обещание build() решится ошибкой 'stopped'
    cancel(id) {
        const cur = this.current;
        if (!cur || (id && cur.id !== id) || cur.killed) return false;
        cur.killed = 'stopped';
        this.kill(cur.child);
        return true;
    }

    // Выключение: синхронно убить и больше не запускать
    stop() {
        this.stopped = true;
        this.cancel();
    }
}

module.exports = { BuildProcess, BuildError };
