// Процесс одной сборки оглавления галереи (запускает galleryBuildProc.js). Считает тем же кодом, что API (computeIndex), но в своём
// потоке: разбор сцен большой игры держит поток 40–100 с, и пока он шёл в API, сервер не отвечал никому.
//   родитель → { op: 'build', id } | { op: 'stale', id } — только посчитать ничьи картинки игры (galleryStale.js), ничего не записывая
//   процесс → { type: 'ready' } | { type: 'progress', done, total } | { type: 'done', … } | { type: 'error', message }
// Оглавление и склейки не идут через IPC: процесс кладёт их в _media/<игра> как `*.<pid>.next`, API переименовывает (commitIndex)
const fs = require('fs');
const os = require('os');

// Приоритет — тот же, что у ffmpeg галереи (nice 10). В Linux nice — свойство нити, поэтому ставим каждой; запасной путь — весь процесс
const NICE = Number(process.env.MIMIKIN_BUILD_NICE) || 10;
try {
    for (const t of fs.readdirSync('/proc/self/task')) { try { os.setPriority(Number(t), NICE); } catch { /* нить уже вышла */ } }
} catch { try { os.setPriority(NICE); } catch { /* нет прав — идём как есть */ } }

// API закончился: сборка ему не нужна
process.on('disconnect', () => process.exit(0));

const gallery = require('./gallery.js');
gallery.setDependencies({ gamesDir: process.env.MIMIKIN_BUILD_GAMES, mediaDir: process.env.MIMIKIN_BUILD_MEDIA });

const send = (m, cb) => { if (process.connected) process.send(m, cb); else cb?.(); };
// Пик памяти процесса для журнала: по нему видно, хватает ли предела кучи
const peakMb = () => {
    try { return Math.round(Number((fs.readFileSync('/proc/self/status', 'utf8').match(/VmHWM:\s+(\d+)/) || [])[1] || 0) / 1024); } catch { return 0; }
};

process.once('message', async (m) => {
    if (!['build', 'stale'].includes(m?.op) || typeof m.id !== 'string') return process.exit(0);
    const job = { done: 0, total: 0 };
    let last = '';
    // Не чаще двух раз в секунду и только при изменении. Пока идёт синхронный разбор, таймер стоит — счёт замирает, как и раньше. step —
    // начался следующий этап (gallery.js, beat): картинок не прибавилось, но сборка жива, и срок молчания (quietMs) идёт заново
    const tick = setInterval(() => {
        const k = `${job.done}/${job.total}/${job.step || 0}`;
        if (k !== last) { last = k; send({ type: 'progress', done: job.done, total: job.total }); }
    }, 500);
    let out;
    try {
        const t0 = Date.now();
        if (m.op === 'stale') out = { type: 'done', ...(await gallery.staleOf(m.id)), ms: Date.now() - t0, peakMb: peakMb() };
        else {
            const b = await gallery.computeIndex(m.id, job, { tag: process.pid });
            await gallery.stageIndex(m.id, b.index, process.pid);
            out = {
                type: 'done', scenes: b.scenes, floorKeys: b.floorKeys, visionPending: b.visionPending, scripts: b.index.scripts || '', files: b.files,
                builtAt: b.index.builtAt, counts: b.index.counts, albums: b.index.albums.length, ms: Date.now() - t0, peakMb: peakMb(),
                // Заменять ли прежнее: паспорт сборки остался в самом оглавлении, сообщение коротким
                verdict: { ...b.verdict, less: undefined, say: b.verdict.say.slice(0, 500) },
            };
        }
    } catch (e) {
        // Пути игр в журнал и IPC не несём
        out = { type: 'error', message: String(e?.message || e).replace(/\/\S+/g, '…').slice(0, 300) };
    }
    clearInterval(tick);
    // API отключился, пока считали: записанное никому не нужно
    if (!process.connected) { await gallery.dropStaged(m.id, process.pid).catch(() => {}); process.exit(0); }
    send(out, () => process.exit(0));
});
send({ type: 'ready' });
