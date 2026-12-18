// Порядок показа кадров альбома анимации. Общий формат альбома: files — файлы по разу (как раньше), seq — номера файлов в порядке
// показа с повторами (туда-обратно, свой порядок PA_START … [3,2,3,2,1]), delays — мс на каждый показ (на каждый номер seq, а без
// seq — на каждый файл), fps — средний темп для старых клиентов и прежнего избранного. Без seq и delays альбом играет как раньше
const MIN_MS = Math.round(1000 / 30);   // не быстрее 30 кадров в секунду — как fps альбома
const MAX_MS = 3000;                     // задержка одного кадра — до 3 с: дольше это уже не анимация, а стоп-кадр
const msOf = (w) => Math.max(MIN_MS, Math.min(MAX_MS, Math.round((Number(w) || 1) * 1000 / 60)));

// parts — клипы альбома по порядку: { finished, wait, seq?, delays?, once? } (seq — номера кадров в finished по порядку показа,
// delays — кадров игры на каждый показ; без seq — каждый кадр по разу со средней паузой wait; once — игра крутит клип один круг);
// fileOf — кадр → номер файла альбома; files — файлы альбома. Ответ — [[файл, мс], …] или null: каждый файл по разу и с одним
// темпом (альбом прежний). Когда клипов два и больше, первый показ каждого несёт третий элемент — метку начала клипа (1 — крутится,
// 2 — один круг), и порядок возвращается всегда: границы клипов нужны плееру, даже если порядок «простой»
function playOf(parts, fileOf, files) {
    const out = [];
    const starts = [];     // индексы в out, с которых начинается клип, и его метка
    const seen = new Set();
    for (const p of parts || []) {
        const order = Array.isArray(p.seq) ? p.seq.map((j, q) => [p.finished[j], p.delays[q]]) : p.finished.map((it) => [it, p.wait]);
        const seg = [];
        for (const [it, w] of order) {
            const k = fileOf.get(it);
            if (k === undefined) continue;
            const last = seg[seg.length - 1];
            // Тот же файл подряд (кадры, что сложились в одну картинку) — один показ подольше. Через границу клипов — нет: новый клип
            // начинается своим показом, даже если предыдущий кончился на том же кадре
            if (last && last[0] === files[k]) { last[1] += Number(w) || 1; continue; }
            seg.push([files[k], Number(w) || 1]);
        }
        if (!seg.length) continue;
        // Стадии одной петли различаются сырым темпом игры (1 и 2 кадра на ячейку), а при показе оба упираются в MIN_MS: клип кадр в
        // кадр тот же, и счётчик «анимаций» считал бы его дважды
        const sig = JSON.stringify([!!p.once, seg.map(([f, w]) => [f, msOf(w)])]);
        if (seen.has(sig)) continue;
        seen.add(sig);
        starts.push([out.length, p.once ? 2 : 1]);
        out.push(...seg);
    }
    const play = out.map(([f, w]) => [f, msOf(w)]);
    if (play.length < 2) return null;
    if (starts.length >= 2) {
        for (const [at, mark] of starts) play[at].push(mark);
        return play;
    }
    const plain = play.length === files.length && play.every(([f], i) => f === files[i]) && play.every(([, ms]) => ms === play[0][1]);
    return plain ? null : play;
}

// Порядок показа (play) → seq и delays по нынешним файлам альбома: после playOf сборка ещё убирает и переставляет файлы. Пропавший
// файл выпадает из порядка; файл альбома, которого в порядке нет, — порядок уже не про этот альбом: показ прежний (fps).
// Метки начала клипов (третий элемент) становятся clips — позициями начала каждого клипа (в seq; без seq — номера файлов: кадр k
// показывают на позиции k) — и once — номерами клипов «один круг». Метка пропавшего файла переходит на следующий оставшийся показ;
// через метку показы не сливаются
function playIndex(a) {
    if (!a || !a.play) return a;
    const { play, ...rest } = a;
    const at = new Map((rest.files || []).map((f, i) => [f, i]));
    const seq = [];
    const delays = [];
    const clips = [];
    const once = [];
    let mark = 0;
    for (const [f, ms, m] of play) {
        if (m) mark = m;
        const k = at.get(f);
        if (k === undefined) continue;
        if (!mark && seq.length && seq[seq.length - 1] === k) { delays[delays.length - 1] = Math.min(MAX_MS, delays[delays.length - 1] + ms); continue; }
        if (mark) { if (mark === 2) once.push(clips.length); clips.push(seq.length); mark = 0; }
        seq.push(k);
        delays.push(ms);
    }
    if (seq.length < 2 || new Set(seq).size !== rest.files.length) return rest;
    const cut = clips.length >= 2 ? { clips, ...(once.length ? { once } : {}) } : {};
    const identity = seq.length === rest.files.length && seq.every((k, i) => k === i);
    if (identity && delays.every((d) => d === delays[0])) return { ...rest, ...cut };
    return identity ? { ...rest, delays, ...cut } : { ...rest, seq, delays, ...cut };
}

module.exports = { playOf, playIndex, msOf, MIN_MS, MAX_MS };
