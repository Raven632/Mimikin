// Только для galleryBuildProc.test.js: подкладывается в процесс сборки через execArgv (`--require`), чтобы разбор сцен можно было
// замедлить или оборвать, не оставляя крючков в рабочем коде. Что делать, говорит MIMIKIN_TEST_ANALYZE из env хозяина:
//   spin:N — занять поток на N мс; abort — упасть как при нехватке кучи (SIGABRT); forever — не вернуться никогда;
//   steps:N — N этапов подряд без новых картинок (job.step): каждый ждёт, пока процесс скажет о нём API, не дольше 10 с
// pid процесса пишется в файл MIMIKIN_TEST_PIDFILE (если задан)
const fs = require('fs');
const scenes = require('./galleryScenes.js');
if (process.env.MIMIKIN_TEST_PIDFILE) fs.appendFileSync(process.env.MIMIKIN_TEST_PIDFILE, `${process.pid}\n`);
const real = scenes.analyze;
scenes.analyze = function slow(...args) {
    const [what, n] = String(process.env.MIMIKIN_TEST_ANALYZE || '').split(':');
    if (what === 'spin') { const end = Date.now() + Number(n); while (Date.now() < end) { /* поток занят */ } }
    else if (what === 'abort') process.kill(process.pid, 'SIGABRT');
    else if (what === 'forever') for (;;) { /* не возвращаемся */ }
    return real.apply(this, args);
};
const [mode, count] = String(process.env.MIMIKIN_TEST_ANALYZE || '').split(':');
if (mode === 'steps') {
    let told = 0;
    const send = process.send;
    process.send = function (m, ...rest) { if (m?.type === 'progress') told++; return send.call(this, m, ...rest); };
    const gallery = require('./gallery.js');
    const build = gallery.computeIndex;
    gallery.computeIndex = async function (id, job, ...rest) {
        for (let n = 1; n <= Number(count); n++) {
            const was = told;
            job.step = n;
            for (const end = Date.now() + 10e3; told === was;) {
                if (Date.now() > end) throw new Error('этап прошёл молча');
                await new Promise((r) => setTimeout(r, 20));
            }
        }
        return build.call(this, id, job, ...rest);
    };
}
