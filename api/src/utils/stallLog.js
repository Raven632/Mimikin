// Журнал остановок сервера: цикл событий занят дольше порога — строка «сервер стоял N мс, идёт: …». У сервера нет журнала времени
// запросов, и без этой строки «лента замерла на минуту» не отличить от сети: когда стоял главный поток и что делал, иначе не узнать.
// Таймер ждёт every мс и смотрит, на сколько опоздал: опоздание = сколько поток был занят (монитор Node считает то же, но не знает
// момента). Что шло в это время, спрашиваем у describe(от какого момента) — сборка могла закончиться, пока таймер ждал своей очереди
function watchStalls({ over = 1000, every = 100, describe = () => [], log = console.warn, now = Date.now } = {}) {
    let last = now();
    const timer = setInterval(() => {
        const t = now();
        const late = t - last - every;
        const from = last;
        last = t;
        if (late < over) return;
        let what = [];
        try { what = describe(from) || []; } catch { /* журнал не должен ронять сервер */ }
        log(`[Медленно] сервер стоял ${Math.round(late)} мс, идёт: ${what.length ? what.join(', ') : 'неизвестно'}`);
    }, every);
    timer.unref();
    return () => clearInterval(timer);
}

module.exports = { watchStalls };
