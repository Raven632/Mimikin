// Темп покадровой анимации в избранном (PUT/GET /api/favorites): кроме кадров (frames, без повторов) и среднего fps — порядок
// показа seq (номера кадров с повторами: «Boat-000, 001, 000, 007») и задержки delays (мс на каждый показ, а без seq — на каждый
// кадр). Так их отдаёт галерея (drillFrames.timing). Чужое не храним: номера в пределах кадров, задержки — целые мс в разумных
// границах (долгую паузу плагина подрезаем, а не отказываем: иначе сердечко у такой анимации не ставилось бы вовсе), длина —
// не больше SEQ_MAX
const SEQ_MAX = 4000;
const DELAY_MIN = 10;      // мс: быстрее экран не покажет
const DELAY_MAX = 60000;   // мс: дольше минуты кадр анимации не держит никто

// Проверка присланного: { seq?, delays? } или null — прислали, но не то (запрос отклоняем). Ничего не прислали — {}
function clean(count, seq, delays) {
    const out = {};
    if (seq !== undefined && seq !== null) {
        if (!Array.isArray(seq) || seq.length < 2 || seq.length > SEQ_MAX || !seq.every((i) => Number.isInteger(i) && i >= 0 && i < count)) return null;
        out.seq = seq;
    }
    if (delays !== undefined && delays !== null) {
        const len = out.seq ? out.seq.length : count;
        if (!Array.isArray(delays) || delays.length !== len || !delays.every((d) => typeof d === 'number' && Number.isFinite(d) && d > 0)) return null;
        out.delays = delays.map((d) => Math.min(DELAY_MAX, Math.max(DELAY_MIN, Math.round(d))));
    }
    return out;
}

// Кадры записи сменили адрес или пропали (склейку пересобрали): to[i] — новый номер кадра i или -1. Показы пропавших кадров уходят
// вместе с их задержками; меньше двух показов — без порядка и задержек (играет как раньше, по fps)
function remap(saved, to) {
    const out = {};
    const seq = Array.isArray(saved?.seq) ? saved.seq : null;
    const delays = Array.isArray(saved?.delays) ? saved.delays : null;
    const order = seq || to.map((x, i) => i);
    const keep = order.map((_, k) => k).filter((k) => Number.isInteger(order[k]) && to[order[k]] >= 0);
    if (keep.length < 2) return out;
    if (seq) out.seq = keep.map((k) => to[seq[k]]);
    if (delays && delays.length === order.length) out.delays = keep.map((k) => delays[k]);
    return out;
}

module.exports = { clean, remap, SEQ_MAX, DELAY_MIN, DELAY_MAX };
