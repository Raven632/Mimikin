// Долгий расчёт на JS держит все запросы сервера, пока не кончится: первый проход «Кто есть кто» по большой игре — секунды, и
// картинки той же карточки ждали за ним. Такие циклы отдают ход каждые SLICE_MS работы:
// const tick = slicer(); for (…) { …; await tick(); } — пока срок не вышел, tick() ничего не ждёт
const SLICE_MS = 15;
function slicer(ms = SLICE_MS) {
    let from = performance.now();
    return async () => {
        if (performance.now() - from < ms) return;
        await new Promise((done) => setImmediate(done));
        from = performance.now();
    };
}

module.exports = { slicer, SLICE_MS };
