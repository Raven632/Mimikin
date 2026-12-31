const crypto = require('crypto');
const { FFMPEG_ONE } = require('./galleryModels.js');

// Склейка кадра сцены (@cg) из слоёв: строки фильтров ffmpeg и его аргументы. Без чтения файлов и без запуска — только
// строки и числа. Отдельным модулем, чтобы кадр у сервера и у помощника собирался одним кодом (Dockerfile.helper кладёт этот
// файл в образ) и не зависел от gallery.js

const THUMB_WIDTH = 360;
// Быстрое сжатие (compression_level 0): кадр анимации нужен сейчас, а файл чуть больше — не беда
const FRAME_OUT = ['-frames:v', '1', '-c:v', 'libwebp', '-quality', '85', '-compression_level', '0', '-f', 'webp'];
const THUMB_OUT = ['-frames:v', '1', '-c:v', 'libwebp', '-quality', '70', '-f', 'webp'];

// Кадр листа анимации: слой с cell берёт n-й кадр листа (лист режет сервер один раз)
const cellOf = (p) => (p.cell && Number.isInteger(p.cell.n) && p.cell.n > 1 ? p.cell : null);
// Ключ источника слоя: картинка целиком или её кадр в листе. Одинаковый ключ — один вход ffmpeg
const srcKey = (p) => { const c = cellOf(p); return c ? `${p.rel}#${Math.max(0, Math.min(c.n - 1, Number(c.i) || 0))}/${c.n}${c.dir}` : p.rel; };
// Нарезка листа на n кадров (фильтр ffmpeg): dir 'h' — в ряд, иначе в столбец; «g<столбцы>x<ряды>k<увеличение>» — сетка
// листа персонажа (gallerySprites.js): клетки по рядам слева направо, каждая увеличена ближайшим соседом (пиксельная графика
// без размытия). null — сетка не сходится с n
function cellFilter(n, dir) {
    const g = /^g(\d{1,2})x(\d{1,2})k([1-8])$/.exec(String(dir));
    if (g) return Number(g[1]) * Number(g[2]) === n ? `crop=trunc(iw/${g[1]})*${g[1]}:trunc(ih/${g[2]})*${g[2]}:0:0,untile=${g[1]}x${g[2]},scale=iw*${g[3]}:ih*${g[3]}:flags=neighbor` : null;
    if (String(dir).startsWith('g')) return null;
    return dir === 'h' ? `crop=trunc(iw/${n})*${n}:ih:0:0,untile=${n}x1` : `crop=iw:trunc(ih/${n})*${n}:0:0,untile=1x${n}`;
}
// Режим наложения слоя (b, команда «Показать картинку»): 1 — сложение, 2 — умножение, 3 — экран, числом. Остальное — обычный слой:
// в данных игр встречаются 30 и 60, движок рисует их обычными. Здесь и фильтр ffmpeg (blend) для каждого режима
const BLEND = { 1: 'addition', 2: 'multiply', 3: 'screen' };
const blendOf = (p) => (Number.isInteger(p?.b) && BLEND[p.b] ? p.b : 0);
const num = (v, d, lo, hi) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);

// Числа слоя из данных игры чистим: не число или чужой размах — слой по умолчанию. Масштаб 5–1000 % (минус — зеркало в MV —
// по модулю), непрозрачность 0–255, положение в пределах ±20000
function clean(p) {
    const zx = num(Math.abs(Number(p.zx ?? 100)), 100, 5, 1000), zy = num(Math.abs(Number(p.zy ?? 100)), 100, 5, 1000);
    const op = num(p.op, 255, 0, 255) / 255;
    const x = Math.round(num(p.x, 0, -20000, 20000)), y = Math.round(num(p.y, 0, -20000, 20000));
    return { zx, zy, op, x, y, b: blendOf(p) };
}

// Слой для провода (рецепт кадра помощнику): числа очищены так же, как в graph (clean), op прежней шкалы 0…255, o — 0 или 1, b —
// только у слоя с режимом наложения; размер источника (iw, ih) дописывает frameSources. graph очищает числа ещё раз у получателя,
// и результат тот же: clean идемпотентна
function wireLayer(p) {
    const { zx, zy, x, y, b } = clean(p);
    return { x, y, zx, zy, op: num(p.op, 255, 0, 255), o: p.o === 1 ? 1 : 0, ...(b ? { b } : {}) };
}
// Слой с провода → слой для graph: источник назван хешем (s), прочее — как есть. Один разбор у помощника и у сверки сервера (renderOwn)
const unwire = ({ s, ...l }) => ({ rel: s, ...l });

// Стороны слоя iw×ih после масштаба — как их посчитает ffmpeg по выражению в graph: чётные, не меньше двух
const scaled = ({ iw, ih }, { zx, zy }) => ({ w: Math.max(2, Math.trunc(iw * zx / 200) * 2), h: Math.max(2, Math.trunc(ih * zy / 200) * 2) });

// Огромный слой, от которого на экране видна малая часть (игра водит камерой по картинке 8988×4872 в 200 %): вырезаем её до
// масштаба — тянуть 175 млн точек ради восьми на медленном процессоре это 20 с и гигабайт памяти. Точки обязаны выйти теми же, поэтому режем не
// где попало: swscale идёт по исходнику шагом from/to в долях 1/65536 и с округлением. Кусок, кратный дроби u:v (несократимая from:to,
// удвоенная), сохраняет шаг; начало сдвигаем, только если шаг выражается точно (100, 200, 400, 50 %), иначе сбилась бы фаза — тогда
// режем лишь конец. Стороны куска — чётные, а нечётный исходник не режем: у цвета swscale бывает половинный размер. pad — запас под фильтр.
// Ось: from — исходник, to — после масштаба, at — место на экране, size — экран → [начало, конец] после масштаба и доля v/u
function cutAxis(from, to, at, size) {
    let g = from;
    for (let r = to; r;) [g, r] = [r, g % r];
    const u = 2 * to / g, v = 2 * from / g;
    const pad = 4 + Math.ceil(4 * to / from);
    const lo = 65536 % (to / g) ? 0 : Math.max(0, Math.floor(Math.min(to - 1, -at - pad) / u) * u);
    const hi = Math.min(to, Math.max(lo + u, Math.ceil((size - at + pad) / u) * u));
    return from & 1 ? { lo: 0, hi: to, k: from / to } : { lo, hi, k: v / u };
}
const CUT_MIN = 8e6;   // меньше сберегаемых точек — слой целиком, строкой, что и раньше: выигрыш незаметен
// Вырезка слоя p (с размером источника iw×ih) или null — слой целиком: { crop: [w, h, x, y] в исходнике, w, h, x, y — после масштаба }
function cutOf(p, screen) {
    if (!(p.iw > 0 && p.ih > 0) || cellOf(p)) return null;
    const l = clean(p), { w, h } = scaled(p, l);
    const x = l.x - (p.o === 1 ? w / 2 : 0), y = l.y - (p.o === 1 ? h / 2 : 0);
    if (w * h < CUT_MIN) return null;
    const a = cutAxis(p.iw, w, x, screen.w), b = cutAxis(p.ih, h, y, screen.h);
    if (w * h - (a.hi - a.lo) * (b.hi - b.lo) < CUT_MIN) return null;
    const px = (v, k) => Math.round(v * k);
    return { crop: [px(a.hi, a.k) - px(a.lo, a.k), px(b.hi, b.k) - px(b.lo, b.k), px(a.lo, a.k), px(b.lo, b.k)], w: a.hi - a.lo, h: b.hi - b.lo, x: x + a.lo, y: y + b.lo };
}

// Сколько точек пройдёт ffmpeg на пачку кадров: каждый источник — раз, каждый слой — после масштаба. От этого предел времени
function pointsOf(jobs, screen) {
    const seen = new Set();
    let n = 0;
    for (const b of jobs) {
        for (const p of b.layers) {
            if (!(p.iw > 0 && p.ih > 0)) continue;
            if (!seen.has(srcKey(p))) { seen.add(srcKey(p)); n += p.iw * p.ih; }
            const { w, h } = cutOf(p, screen) || scaled(p, clean(p));
            n += w * h;
        }
    }
    return n;
}

// Врезка — по её окну (рамка посчитана при сборке): чётные размеры, в пределах экрана. null — кадр целиком
function cropOf(layers, screen) {
    const c = Array.isArray(layers[0]?.crop) ? layers[0].crop.map((v) => Math.max(0, Math.round(Number(v) || 0))) : null;
    if (!c || c[2] < 16 || c[3] < 16) return null;
    const w = Math.min(c[2], screen.w - c[0]) & ~1, h = Math.min(c[3], screen.h - c[1]) & ~1;
    return w >= 16 && h >= 16 ? { x: c[0], y: c[1], w, h } : null;
}

// Размер готового кадра: окно врезки или весь экран
function frameSize(layers, screen) {
    const c = cropOf(layers, screen);
    return c ? { w: c.w, h: c.h } : { w: screen.w, h: screen.h };
}

// Миниатюра: ширина не больше THUMB_WIDTH, высота — чётная (scale=…:-2 округляет до чётного)
function thumbSize(w, h) {
    const tw = Math.min(THUMB_WIDTH, w);
    return { w: tw, h: 2 * Math.floor((tw * h + w) / (2 * w)) };
}

// Граф фильтров на пачку кадров. jobs — [{ layers, thumb }] (thumb — нужна ли миниатюра), screen — { w, h }.
// inputOf — Map «ключ источника → номер входа ffmpeg или null (слой не прочитался)»; без него входы нумеруются по порядку слоёв.
// Ответ: keys — ключи входов по номерам, filter — строка для -filter_complex, outs — выходы по порядку: [{ job, kind, label }]
function graph(jobs, screen, inputOf = null) {
    if (!inputOf) {
        inputOf = new Map();
        for (const b of jobs) for (const p of b.layers) if (p.rel && !inputOf.has(srcKey(p))) inputOf.set(srcKey(p), inputOf.size);
    }
    const keys = [];
    for (const [key, k] of inputOf) if (k != null) keys[k] = key;
    const used = (p) => p.rel && inputOf.get(srcKey(p)) != null;
    // Картинка в нескольких слоях и кадрах — split на нужное число копий
    const uses = new Map();
    for (const b of jobs) for (const p of b.layers) if (used(p)) uses.set(srcKey(p), (uses.get(srcKey(p)) || 0) + 1);
    const filters = [];
    const taps = new Map();
    for (const [key, u] of uses) {
        const k = inputOf.get(key);
        if (u === 1) { taps.set(key, [`${k}:v`]); continue; }
        const labels = Array.from({ length: u }, (_, j) => `s${k}_${j}`);
        filters.push(`[${k}:v]split=${u}${labels.map((l) => `[${l}]`).join('')}`);
        taps.set(key, labels);
    }
    const outs = [];
    jobs.forEach((b, j) => {
        filters.push(`color=c=black:s=${screen.w}x${screen.h}:d=1[f${j}b0]`);
        let n = 0;
        for (const p of b.layers) {
            if (!used(p)) continue;
            const src = taps.get(srcKey(p)).shift();
            const { zx, zy, op, x, y, b: mode } = clean(p);
            // Начало отсчёта: 0 — левый верхний угол, 1 — центр. Размер после масштаба — w, h наложения
            const cx = p.o === 1 ? 'w/2' : '0', cy = p.o === 1 ? 'h/2' : '0';
            const cut = cutOf(p, screen);
            const size = cut ? `crop=${cut.crop.join(':')}:exact=1,scale=${cut.w}:${cut.h}` : `scale=max(2\\,trunc(iw*${zx}/200)*2):max(2\\,trunc(ih*${zy}/200)*2)`;
            filters.push(`[${src}]format=rgba,${size},colorchannelmixer=aa=${op.toFixed(3)}[f${j}l${n}]`);
            const at = cut ? `overlay=x=${cut.x}:y=${cut.y}:format=auto` : `overlay=x=${x}-${cx}:y=${y}-${cy}:format=auto`;
            if (!mode) filters.push(`[f${j}b${n}][f${j}l${n}]${at}[f${j}b${n + 1}]`);
            else {
                // blend кладёт кадр на кадр того же размера и прозрачности не знает: слой сначала ложится на свой экран — белый у
                // умножения, чёрный у остальных. Цвет экрана в этих режимах фон не меняет, и прозрачное остаётся прозрачным. Каналы —
                // порознь (gbrp), дальше кадр снова bgra, как у обычных слоёв
                filters.push(`color=c=${mode === 2 ? 'white' : 'black'}:s=${screen.w}x${screen.h}:d=1[f${j}c${n}]`, `[f${j}c${n}][f${j}l${n}]${at},format=gbrp[f${j}m${n}]`);
                filters.push(`[f${j}b${n}]format=gbrp[f${j}d${n}]`, `[f${j}d${n}][f${j}m${n}]blend=all_mode=${BLEND[mode]},format=bgra[f${j}b${n + 1}]`);
            }
            n++;
        }
        const c = cropOf(b.layers, screen);
        if (c) { filters.push(`[f${j}b${n}]crop=${c.w}:${c.h}:${c.x}:${c.y}[f${j}b${n + 1}]`); n++; }
        // Миниатюра (для сетки альбомов) — из того же кадра, без второго ffmpeg
        let last = `f${j}b${n}`;
        if (b.thumb) {
            filters.push(`[${last}]split[f${j}o][f${j}t]`, `[f${j}t]scale='min(${THUMB_WIDTH},iw)':-2[f${j}m]`);
            last = `f${j}o`;
            outs.push({ job: j, kind: 'thumb', label: `f${j}m` });
        }
        outs.push({ job: j, kind: 'frame', label: last });
    });
    return { keys, filter: filters.join(';'), outs };
}

// Аргументы ffmpeg. inputs — ['-i', файл, …], files — файл на каждый выход g.outs (в том же порядке)
function argv(inputs, g, files) {
    const args = ['-v', 'error', '-y', ...FFMPEG_ONE, ...inputs, '-filter_complex', g.filter];
    g.outs.forEach((o, i) => args.push('-map', `[${o.label}]`, ...(o.kind === 'thumb' ? THUMB_OUT : FRAME_OUT), files[i]));
    return args;
}

// Проверка файла, который прислали или сделали: простой WebP с одним кадром VP8 нужного размера, и ничего больше. Свои
// кодировщики ffmpeg так и пишут. VP8L (в нём была ошибка CVE-2023-4863), VP8X, анимация и метаданные — отказ.
// Пустая строка — файл годится, иначе причина
function checkWebp(buf, { w, h, max = Infinity } = {}) {
    if (!Buffer.isBuffer(buf) || buf.length < 30) return 'файл короче заголовка WebP';
    if (buf.length > max) return 'файл больше предела';
    if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return 'не WebP';
    if (buf.readUInt32LE(4) + 8 !== buf.length) return 'длина RIFF не сходится с длиной файла';
    if (buf.toString('latin1', 12, 16) !== 'VP8 ') return 'не простой VP8';
    const size = buf.readUInt32LE(16);
    // Фрагменты выровнены по чётному числу байт; после единственного фрагмента файл кончается
    if (20 + size + (size & 1) !== buf.length) return 'после кадра есть лишнее';
    if (size < 10) return 'кадр VP8 короче заголовка';
    // Кадровый тег: младший бит 0 — ключевой кадр (остальные без картинки нам не нужны)
    if (buf[20] & 1) return 'не ключевой кадр';
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return 'нет начального кода VP8';
    const width = buf.readUInt16LE(26), height = buf.readUInt16LE(28);
    if ((width >> 14) !== 0 || (height >> 14) !== 0) return 'у кадра есть масштаб';
    if ((width & 0x3fff) !== w || (height & 0x3fff) !== h) return `размер ${width & 0x3fff}x${height & 0x3fff}, ждали ${w}x${h}`;
    return '';
}

// Набор рецептов, по которым считается подпись кода. Каждый берёт свою ветку склейки: лист, обрезка, непрозрачность,
// центр, зеркало, одна картинка в трёх слоях (split), слой, который не прочитался, общий фон под кадрами листа, числа за пределами,
// огромный слой, режимы наложения
const L = (rel, extra = {}) => ({ rel, ...extra });
const SCREEN = { w: 816, h: 624 };
const SAMPLES = [
    { screen: SCREEN, jobs: [{ thumb: true, layers: [L('img/pictures/bg.png'), L('img/pictures/sheet.png', { cell: { n: 4, i: 2, dir: 'h' }, x: 120, y: 40 })] }] },
    { screen: SCREEN, jobs: [{ thumb: true, layers: [L('img/pictures/a.png', { crop: [100, 50, 301, 203] }), L('img/pictures/b.png', { x: -30, y: 12 })] }] },
    { screen: SCREEN, jobs: [{ thumb: false, layers: [L('img/pictures/a.png'), L('img/pictures/b.png', { op: 128.4 }), L('img/pictures/c.png', { op: 0 })] }] },
    { screen: SCREEN, jobs: [{ thumb: true, layers: [L('img/pictures/a.png', { o: 1, x: 408, y: 312, zx: 150, zy: 50 })] }] },
    { screen: SCREEN, jobs: [{ thumb: true, layers: [L('img/pictures/a.png', { zx: -100, zy: 100, x: 816 })] }] },
    { screen: SCREEN, jobs: [{ thumb: true, layers: [L('img/pictures/a.png'), L('img/pictures/a.png', { x: 10 }), L('img/pictures/a.png', { y: 10, op: 200 })] }] },
    { screen: SCREEN, inputOf: [['img/pictures/a.png', 0], ['img/pictures/gone.png', null]], jobs: [{ thumb: false, layers: [L('img/pictures/a.png'), L('img/pictures/gone.png'), L('', { x: 5 })] }] },
    // Общий фон под восемью кадрами листа: одна картинка в восьми кадрах пачки — split=8 и разбор меток по порядку кадров
    { screen: SCREEN, jobs: Array.from({ length: 8 }, (_, i) => ({ thumb: true, layers: [L('img/pictures/bg.png'), L('img/pictures/sheet.png', { cell: { n: 8, i, dir: 'h' } })] })) },
    // Числа за пределами: масштаб, положение, непрозрачность, o строкой, узкая врезка — каждый предел clean и cropOf в подписи
    { screen: SCREEN, jobs: [
        { thumb: true, layers: [L('img/pictures/a.png', { zx: 2000, zy: -3, x: 30000, y: -30000, op: 300 }), L('img/pictures/b.png', { op: 'abc', o: '1', x: 20001.6 })] },
        { thumb: false, layers: [L('img/pictures/a.png', { crop: [0, 0, 15, 100] }), L('img/pictures/b.png', { zx: 4, zy: 1001, op: -5, y: -20001 })] },
        { thumb: false, layers: [L('img/pictures/a.png', { crop: [0, 0, 20, 100] })] },
    ] },
    // Огромный слой: вырезка видимой части с обеих сторон (200 %), только с конца (80 %) и слой мельче порога — целиком
    { screen: SCREEN, jobs: [
        { thumb: true, layers: [L('img/pictures/a.png', { iw: 4000, ih: 3000, zx: 200, zy: 200, x: -3001, y: -2000 }), L('img/pictures/b.png', { iw: 816, ih: 624, zx: 300, zy: 300 })] },
        { thumb: false, layers: [L('img/pictures/c.png', { iw: 9000, ih: 4800, zx: 80, zy: 80, o: 1, x: 3000, y: 1000, op: 90 })] },
    ] },
    // Режимы наложения: каждый свой, непрозрачность и центр у слоя с режимом, обычный слой после него; чужое число — обычный слой
    { screen: SCREEN, jobs: [{ thumb: true, layers: [L('img/pictures/a.png'), L('img/pictures/b.png', { b: 1, x: 5, op: 200 }), L('img/pictures/c.png', { b: 2, o: 1, x: 408, y: 312, zx: 150 }), L('img/pictures/b.png', { b: 3 }), L('img/pictures/c.png', { b: 30 })] }] },
];

// Подпись кода склейки — по поведению: sha256 строк, которые он даёт на SAMPLES. Правка комментария или имени переменной её
// не меняет, а помощник с другой подписью склеивать не должен
function codeOf() {
    const graphs = SAMPLES.map((s) => {
        const g = graph(s.jobs, s.screen, s.inputOf ? new Map(s.inputOf) : null);
        return { g, args: argv(g.keys.flatMap((k, i) => ['-i', `in${i}`]), g, g.outs.map((o, i) => `out${i}`)) };
    });
    const sizes = [frameSize([{ crop: [10, 10, 301, 203] }], SCREEN), frameSize([{}], SCREEN), thumbSize(816, 624), thumbSize(200, 101), thumbSize(360, 200)];
    return crypto.createHash('sha256').update(JSON.stringify({ graphs, sizes })).digest('hex').slice(0, 16);
}
const CODE = codeOf();

module.exports = { THUMB_WIDTH, FRAME_OUT, THUMB_OUT, cellOf, srcKey, cellFilter, blendOf, clean, wireLayer, unwire, cutOf, pointsOf, frameSize, thumbSize, graph, argv, checkWebp, SAMPLES, CODE, codeOf };
