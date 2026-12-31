// Здоровье сборки оглавления галереи (gallery.js, computeIndex): что сорвалось, пока она шла, и можно ли ею заменить прежнее
// оглавление. Раньше любой сбой по дороге (не прочитались события, ffmpeg снят по времени) давал оглавление «сцен нет», и оно
// молча вставало на место хорошего — навсегда.
//   сбой        — файл есть, но не прочитался; замер не дождался ffmpeg; шаг сборки упал. «Файла нет» — не сбой
//   паспорт     — index.health: сбои, сработавшие пределы, что исправила самопроверка. У чистой сборки его нет вовсе
//   лестница    — сборка со сбоем прежнее не заменяет: ещё три попытки, через 1 ч, 6 ч и сутки, потом принимаем то, что есть.
//                 Файл, битый у самого автора, не прочитается никогда, а игра не должна остаться со старым оглавлением навечно
const CG_PREFIX = '@cg/';
const HOUR = 60 * 60 * 1000;
const LADDER = [HOUR, 6 * HOUR, 24 * HOUR];
// Ждём ли ещё срока повтора. Дальше суток он не бывает: если дальше — часы сервера переводили, и ждать пришлось бы годы
const waits = (state, now = Date.now()) => state.next > now && state.next - now <= LADDER[LADDER.length - 1];
const FAILS_KEPT = 30;    // сбоев в паспорте поимённо; больше — числом (нет ffmpeg — не измерилось ничего)
// Резко меньше: пропала четверть и больше — но не из-за двух сцен маленькой игры. Пропало всё — резко всегда
const LESS_MIN = { scenes: 3, shown: 20, all: 20 };

class Health {
    constructor() {
        this.fails = new Set();
        this.limits = {};
        this.fixed = {};
        this.odd = {};
        this.lost = 0;             // замеров, сорванных сервером (gallery.pixels)
        this.broken = new Set();   // картинки, которые ffmpeg не разбирает: битые у автора, повтор не поможет — не сбой
    }

    // e — ошибка шага: код или начало текста, без путей сервера
    fail(what, e = null) { this.fails.add(e ? `${what}: ${e.code || String(e.message || e).replace(/\/\S+/g, '…').slice(0, 80)}` : what); }
    limit(name, n = 1) { this.limits[name] = (this.limits[name] || 0) + n; }

    passport() {
        const list = [...this.fails].sort();
        if (this.broken.size) this.odd.broken = this.broken.size;
        return {
            ...(list.length ? { fails: list.slice(0, FAILS_KEPT) } : {}),
            ...(list.length > FAILS_KEPT ? { more: list.length - FAILS_KEPT } : {}),
            ...Object.fromEntries(['limits', 'fixed', 'odd'].map((k) => [k, Object.fromEntries(Object.entries(this[k]).filter(([, n]) => n))]).filter(([, v]) => Object.keys(v).length)),
        };
    }
}

// --- Самопроверка ---

// Ключ альбома — его адрес для сценария, плеера и закладок: у двоих с одним ключом второй открывал первого. Первый остаётся при
// своём, второй получает «#2» — вместе с тем, что было дано ключу (by: сценарии, сцены-гости). Пометка в конце («#loop», «#par»)
// остаётся концом: по ней узнают петлю
function uniqueKeys(albums, by = []) {
    const all = new Set(albums.map((a) => a.key));
    const seen = new Set();
    let n = 0;
    for (const a of albums) {
        if (!seen.has(a.key)) { seen.add(a.key); continue; }
        const [, stem, tail = ''] = /^([^]*?)(#(?:loop|par|parts|sprite\d*))?$/.exec(a.key);
        let k = 2;
        while (all.has(`${stem}#${k}${tail}`)) k++;
        const key = `${stem}#${k}${tail}`;
        for (const m of by) if (m.has(a.key)) m.set(key, m.get(a.key));
        a.key = key;
        all.add(key);
        n++;
    }
    return n;
}

// Один файл в альбоме дважды — остаётся первый. У анимации повтор бывает нужен (туда-обратно), а у альбома со сценами-гостями
// (hosted) на номера файлов ссылаются сцены: их не трогаем, только считаем (oddities)
const still = (a) => !a.anim && !a.spine && !a.live2d;
function uniqueFrames(albums, hosted) {
    let n = 0;
    for (const a of albums) {
        if (!still(a) || hosted.has(a.key)) continue;
        const files = [...new Set(a.files)];
        n += a.files.length - files.length;
        if (files.length < a.files.length) a.files = files;
    }
    return n;
}

// Обложка — кадр своего альбома (её выбирают раньше, чем из альбома уходят повторы и основы сцен). У диалогов, Spine и Live2D
// обложка не из списка файлов так и задумана. pick — то же правило выбора, что у остальных обложек (gallery.js, coverPicker)
function ownCovers(albums, pick) {
    let n = 0;
    for (const a of albums) {
        if (!a.cover || a.kind === 'dialogue' || a.spine || a.live2d || !a.files.length || a.files.includes(a.cover)) continue;
        const c = pick(a);
        a.cover = a.files.includes(c) ? c : a.files[0];
        n++;
    }
    return n;
}

// Чего сборка починить не может — только счёт: кадры, у которых слой не из файлов игры или без размера (не прочитался);
// адреса склеек без описания; альбомы без единого файла; повторы кадра, которые убрать нельзя
function oddities(albums, frames, entries) {
    const lost = (l) => { const e = entries.get(l.rel); return !e || (!e.video && !(e.w > 0)); };
    const files = new Set(albums.flatMap((a) => a.files));
    return {
        layers: Object.values(frames).filter((ls) => ls.some(lost)).length,
        frames: [...files].filter((f) => f.startsWith(CG_PREFIX) && !frames[f.slice(CG_PREFIX.length)]).length,
        empty: albums.filter((a) => !a.files.length && a.kind !== 'dialogue').length,
        repeats: albums.filter((a) => still(a) && new Set(a.files).size < a.files.length).length,
    };
}

// --- Замена прежнего ---

// Сколько в оглавлении сцен (вместе с диалогами: распознавание переводит их туда и обратно), кадров на виду (CG и анимации) и всех
function sumOf(index) {
    const shown = new Set();
    const all = new Set();
    let scenes = 0;
    for (const a of index.albums || []) {
        if (a.script) scenes += Math.max(1, a.scenes?.length || 0);
        if (a.kind === 'engine') continue;
        for (const f of a.files || []) { all.add(f); if (a.anim || a.kind === 'cg' || a.kind === 'animation') shown.add(f); }
    }
    return { scenes, shown: shown.size, all: all.size };
}

// Вид сбоя без имени файла: «замер …», «ролик …», а у чтения — его исход в конце («… EIO», «… не разобран»)
const failKind = (x) => /^(?:замер|ролик) /.exec(x)?.[0] || x.slice(x.lastIndexOf(' '));

// Что резко упало: { scenes: [было, стало], … } или null
function lessOf(was, now, keys = Object.keys(LESS_MIN)) {
    const out = {};
    for (const k of keys) {
        const lost = (was[k] || 0) - now[k];
        if (lost > 0 && (!now[k] || (lost >= LESS_MIN[k] && lost * 4 >= was[k]))) out[k] = [was[k], now[k]];
    }
    return Object.keys(out).length ? out : null;
}

const WORDS = { scenes: 'сцен', shown: 'кадров CG и анимаций', all: 'всех кадров' };
const lessText = (less) => Object.entries(less).map(([k, [a, b]]) => `${WORDS[k]} ${a} → ${b}`).join(', ');
const pauseText = (ms) => `${Math.max(1, Math.round(ms / HOUR))} ч`;

// Заменять ли прежнее оглавление новым.
//   prev  — прежнее, как лежит на диске, или null; index — новое; fails — сбои этой сборки; sameData — события с тех пор не меняли
//   state — лестница игры (gallery-retry.json: { n, next, rules }) или null; rules — общие отметки правил этого кода: лестница с
//   другими уже не в счёт. rulesOf(index) — все отметки, по которым собрано оглавление
// Ответ: { take, state, was, less, tries, say }
//   take: false — прежнее остаётся; state — когда пробовать снова (null — незачем)
//   was   — копия прежнего рядом (папка was/): 'new' — положить, 'stay' — оставить ту, что есть, 'drop' — убрать
//   say   — строка журнала или ''
function judge({ prev, index, sameData = true, fails = [], state = null, rules = '', rulesOf, now = Date.now() }) {
    const sum = sumOf(index);
    const old = prev && sumOf(prev);
    // Прежнее приняли с этими же сбоями (лестница кончилась): второй раз их не ждём, иначе каждая сборка такой игры шла бы сутки
    const given = (!state && prev?.health) || {};
    // Поимённо помним не все (FAILS_KEPT): сверх того — по виду сбоя. Сотня сорванных замеров не прощает непрочитанных событий
    const known = new Set([...(given.fails || []), ...(given.more ? given.fails.map(failKind) : [])]);
    const fresh = fails.filter((x) => !known.has(x) && !known.has(failKind(x)));
    const poor = !!(prev?.health?.fails || prev?.retryAt);      // прежнее само неполное (первая сборка при сбое)
    const sameFiles = !!prev && sameData && (prev.filesAt || prev.builtAt) === index.filesAt;
    const sameRules = !!prev && rulesOf(prev) === rulesOf(index);
    // Те же файлы и те же правила, а сцен резко меньше — сбой, которого никто не заметил. Кроме ответа распознавания: пробные группы
    // (visionProbe) ждали его диалогами и после «не сцена» уходят законно
    const fall = sameFiles && sameRules && !poor && !prev.visionProbe ? lessOf(old, sum, ['scenes', 'all']) : null;
    if (fresh.length || fall) {
        // Собрали раньше срока (пришли ответы распознавания, открыл человек) — это не попытка лестницы
        const early = !!state && waits(state, now);
        const n = early ? state.n : (state?.n || 0) + 1;
        const why = fresh.length ? `${fresh.slice(0, 3).join(', ')}${fresh.length > 3 ? ` и ещё ${fresh.length - 3}` : ''}` : `без видимой причины ${lessText(fall)}`;
        if (n <= LADDER.length) {
            const next = early ? state.next : now + LADDER[n - 1];
            const again = { n, next, rules };
            const soon = `повтор ${n} из ${LADDER.length} — через ${pauseText(next - now)}`;
            // Показать нечего или прежнее само неполное и не лучше — берём новое, но временно
            if (!prev || (poor && sum.scenes >= old.scenes && sum.all >= old.all)) return { take: true, state: again, was: 'drop', less: null, say: `собрана не полностью (${why}) — показываю что есть, ${soon}` };
            return { take: false, state: again, was: 'stay', less: null, say: `новая сборка неполная (${why}) — остаётся прежняя галерея, ${soon}` };
        }
        const keep = !!prev && !poor;
        const less = keep ? lessOf(old, sum) : null;
        return { take: true, state: null, was: keep ? 'new' : 'drop', less, tries: n, say: `и с ${n}-й попытки то же (${why}) — принимаю как есть${less ? `: ${lessText(less)}` : ''}${keep ? '; прежнее оглавление лежит в was/' : ''}` };
    }
    // Правила сменились — новое принимаем всегда, а прежнее лежит рядом, пока не выйдет следующая удачная сборка. Она бывает уже
    // через час (ответы распознавания), поэтому у игры, которая с тех пор так и осталась беднее, копия остаётся и дальше
    const from = sameFiles && prev.health?.less && Object.fromEntries(Object.entries(prev.health.less).map(([k, v]) => [k, v[0]]));
    const still = from && lessOf(from, sum, Object.keys(from));
    if (still) return { take: true, state: null, was: 'stay', less: still, say: '' };
    if (!prev || sameRules) return { take: true, state: null, was: 'drop', less: null, say: '' };
    const less = sameFiles ? lessOf(old, sum) : null;
    return { take: true, state: null, was: 'new', less, say: less ? `собрана иначе — ${lessText(less)}; прежнее оглавление лежит в was/` : '' };
}

module.exports = { Health, LADDER, waits, uniqueKeys, uniqueFrames, ownCovers, oddities, sumOf, lessOf, judge };
