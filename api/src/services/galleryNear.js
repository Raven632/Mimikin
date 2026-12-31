const os = require('os');
const crypto = require('crypto');
const fsp = require('fs').promises;
const { spawn } = require('child_process');
const { webpSize } = require('../utils/imagehash.js');
const { isWebp } = require('../utils/wholeWebp.js');
const { slicer } = require('../utils/slice.js');

// «Почти одинаковые картинки подряд — в стопке» (сетка галереи): какие соседние альбомы — один и тот же рисунок с небольшими
// изменениями (лицо, капля, чуть другой тон). Главное правило: сомнение — не складывать. Разные сцены в одной стопке хуже, чем
// несложенные похожие, поэтому всё, чего нельзя измерить (нет миниатюры, слишком много кадров), — «не похоже».
//
// Меряем по готовым миниатюрам, уменьшенным до 96×72. dHash 8×8 (imagehash.js) здесь не годится: другой человек мелко в той же
// комнате у него — 5 бит из 64, а сдвинутая на шаг луна — 7. Две меры, обе должны сойтись:
// - самое изменённое место: средняя разница точек в окне 8×8. Другое лицо крупно — 14, капли — 22, другие волосы — 49, другой
//   человек — от 51, другая одежда — от 100;
// - разница против пестроты самих картинок: у тёмных и гладких картинок любая разница мала, и без этого разные тёмные сцены
//   сошлись бы (окно 13, а здесь 0,98). У другого лица — 0,004, у другого текста на том же фоне — 0,15.
// Пороги — между ними с запасом; проверены и на картинках разных игр: 1563 пары, ни одной похожей.
const W = 96;
const H = 72;
const N = W * H * 3;
const WIN = 8;
const NEAR_WIN = 40;
const NEAR_REL = 0.02;
const NEAR_SHAPE = 0.02;      // ширина к высоте — та же
const NEAR_MIN = 3;           // от трёх плиток: стопка из двух места почти не бережёт
const NEAR_FRAMES = 64;       // альбом длиннее не складываем: сверка кадров каждый с каждым
const NEAR_REV = 1;           // правило сходства сменилось — прежние ответы не годятся
const KINDS = ['cg', 'portrait', 'backdrop'];
const BATCH = 48;             // миниатюр на один процесс ffmpeg: ~0,5 с работы, дальше место в очереди — другим
const TIMEOUT_MS = 30 * 1000;

const sha = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);

// Плитки, которые складываем: анимации все видны сразу, а «Отдельные картинки» — не один рисунок
const nearTiles = (index, kind) => index.albums.filter((a) => a.kind === kind && !a.anim && !a.loose && !a.spine && !a.live2d && a.files?.length);
const nearCount = (index) => KINDS.reduce((n, k) => n + nearTiles(index, k).length, 0);

// Миниатюры → точки. Один процесс на пачку: по процессу на миниатюру было бы в десять раз дольше. Счёт кадров не сошёлся (среди них
// битая) — null, пачку разберут по одной
function pixels(bufs) {
    return new Promise((resolve) => {
        const proc = spawn('ffmpeg', ['-v', 'error', '-threads', '1', '-f', 'webp_pipe', '-i', 'pipe:0', '-filter_threads', '1',
            '-vf', `format=rgba,premultiply=inplace=1,scale=${W}:${H}:flags=area,format=rgb24`, '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1']);
        // Никто не ждёт: не отнимаем процессор у игр и страниц
        try { os.setPriority(proc.pid, 15); } catch { /* нет прав или процесс уже вышел — не важно */ }
        const out = [];
        const timer = setTimeout(() => proc.kill('SIGKILL'), TIMEOUT_MS);
        proc.stdout.on('data', (d) => out.push(d));
        proc.stderr.resume();
        proc.stdin.on('error', () => {});
        proc.on('error', () => { clearTimeout(timer); resolve(null); });
        proc.on('close', (code) => {
            clearTimeout(timer);
            const px = Buffer.concat(out);
            resolve(code === 0 && px.length === bufs.length * N ? px : null);
        });
        proc.stdin.end(Buffer.concat(bufs));
    });
}

// Точки и их пестрота (дисперсия) одной картинки
function pic(px, size) {
    let s = 0;
    let q = 0;
    for (let i = 0; i < N; i++) { s += px[i]; q += px[i] * px[i]; }
    return { px, ar: size.w / size.h, v: q / N - (s / N) ** 2 };
}

// Насколько картинки разные: win — самое изменённое место, rel — разница против пестроты. Форма другая — не сравниваем
const sums = new Float64Array((W + 1) * (H + 1));
function measure(a, b) {
    if (Math.abs(a.ar / b.ar - 1) > NEAR_SHAPE) return { win: 255, rel: 9 };
    let sq = 0;
    for (let y = 0, i = 0; y < H; y++) {
        let row = 0;
        for (let x = 0; x < W; x++, i += 3) {
            const r = Math.abs(a.px[i] - b.px[i]);
            const g = Math.abs(a.px[i + 1] - b.px[i + 1]);
            const c = Math.abs(a.px[i + 2] - b.px[i + 2]);
            sq += r * r + g * g + c * c;
            row += Math.max(r, g, c);
            sums[(y + 1) * (W + 1) + x + 1] = sums[y * (W + 1) + x + 1] + row;
        }
    }
    let win = 0;
    for (let y = WIN; y <= H; y += 2) {
        for (let x = WIN; x <= W; x += 2) {
            const v = sums[y * (W + 1) + x] - sums[(y - WIN) * (W + 1) + x] - sums[y * (W + 1) + x - WIN] + sums[(y - WIN) * (W + 1) + x - WIN];
            if (v > win) win = v;
        }
    }
    return { win: win / WIN / WIN, rel: sq / N / (a.v + b.v + 1) };
}
const isNear = (a, b) => { const d = measure(a, b); return d.win < NEAR_WIN && d.rel < NEAR_REL; };

// Отпечаток плитки — по именам миниатюр её обложки и всех кадров: слои склейки уточнились или кадров стало больше — имя другое, и
// прежний ответ к этой плитке уже не относится
const signOf = (cover, names) => sha([cover, ...[...new Set(names)].sort()].join('\n'));

// Стопки одной игры. lists — списки плиток по видам: [{ key, extra, cover, names }], cover и names — имена миниатюр; known — ответы
// прошлого раза { 'отпечаток|отпечаток': 0 | 1 | 2 } (2 — похожи обложки, кадры не сверяли: соседей не хватило на стопку), поэтому
// после пересборки считается только новое. fileOf — где лежит миниатюра; lane — место в общей очереди миниатюр; alive — игру не
// обновили, пока считали. → { groups: [[ { k, s } ]], pairs, miss } (miss — плиток без нужной миниатюры) или null
async function nearGroups({ lists, known = {}, fileOf, lane = (fn) => fn(), alive = () => true }) {
    const tick = slicer();
    const pairs = {};
    const groups = [];
    let miss = 0;
    const have = new Map();     // имя миниатюры → точки, null — нет её или не читается
    const load = async (names) => {
        const want = [...new Set(names)].filter((n) => !have.has(n));
        for (let i = 0; i < want.length; i += BATCH) {
            if (!alive()) return;
            const got = [];
            for (const n of want.slice(i, i + BATCH)) {
                const buf = await fsp.readFile(fileOf(n)).catch(() => null);
                const size = buf && isWebp(buf, buf.length) ? webpSize(buf) : null;
                if (size?.w && size.h) got.push({ n, buf, size });
                else have.set(n, null);
            }
            if (!got.length) continue;
            await lane(async () => {
                const all = await pixels(got.map((x) => x.buf));
                for (const [j, x] of got.entries()) {
                    const px = all ? all.subarray(j * N, (j + 1) * N) : await pixels([x.buf]);
                    have.set(x.n, px && pic(px, x.size));
                    await tick();
                }
            });
        }
    };
    const near = async (p, q) => {
        if (p === q) return true;
        const [a, b] = [have.get(p), have.get(q)];
        if (!a || !b) return false;
        await tick();
        return isNear(a, b);
    };
    // У каждого кадра одного альбома есть похожий в другом, и наоборот. По одной обложке складывать нельзя: у каждой пятой пары
    // похожих обложек остальные кадры — про другое
    const every = async (a, b) => {
        for (const p of a.names) {
            let hit = false;
            for (const q of b.names) if (await near(p, q)) { hit = true; break; }
            if (!hit) return false;
        }
        return true;
    };
    const whole = (a) => a.names.every((n) => have.get(n));
    const pairOf = (a, b) => `${a.s}|${b.s}`;
    const kept = (a, b) => { const v = known[pairOf(a, b)]; return v === 0 || v === 1 || v === 2 ? v : undefined; };
    for (const list of lists) {
        const long = (a) => a.names.length > NEAR_FRAMES;
        // Обложки соседей. Точки держим только текущей пачки: у большой игры тысячи плиток
        const link = [];
        for (let i = 1; i < list.length; i += BATCH) {
            const part = list.slice(i, i + BATCH).map((b, j) => [list[i + j - 1], b]);
            const ask = part.filter(([a, b]) => !long(a) && !long(b) && a.extra === b.extra && kept(a, b) === undefined);
            await load(ask.flatMap(([a, b]) => [a.cover, b.cover]));
            if (!alive()) return null;
            for (const [a, b] of part) {
                let v = long(a) || long(b) || a.extra !== b.extra ? 0 : kept(a, b);
                if (v === undefined) {
                    if (!have.get(a.cover) || !have.get(b.cover)) { miss++; link.push(false); continue; }
                    v = await near(a.cover, b.cover) ? 2 : 0;
                }
                if (a.extra === b.extra && !long(a) && !long(b)) pairs[pairOf(a, b)] = v;
                link.push(v > 0);
            }
            const last = part.at(-1)[1].cover;
            for (const n of have.keys()) if (n !== last) have.delete(n);
        }
        // Ряды из трёх и больше похожих обложек: только у них сверяем все кадры
        const both = async (a, b, next) => {
            const old = kept(a, b);
            if (old === 0 || old === 1) { pairs[pairOf(a, b)] = old; return !!old; }
            if (long(a) || long(b)) return false;
            const names = [a.cover, b.cover, ...a.names, ...b.names];
            // Чего-то нет — заодно и кадры следующих плиток ряда: по процессу на каждую пару было бы вдвое дольше
            if (names.some((n) => !have.has(n))) for (const x of next) { if (names.length >= BATCH || long(x)) break; names.push(x.cover, ...x.names); }
            await load(names);
            if (!alive()) return false;
            if (!have.get(a.cover) || !have.get(b.cover) || !whole(a) || !whole(b)) { miss++; return false; }
            const ok = await near(a.cover, b.cover) && await every(a, b) && await every(b, a);
            pairs[pairOf(a, b)] = ok ? 1 : 0;
            return ok;
        };
        for (let from = 0; from < list.length;) {
            let to = from + 1;
            while (to < list.length && link[to - 1]) to++;
            // Стопка — по первой плитке: каждая похожа и на неё, и на соседнюю. Иначе ряд, что меняется понемногу, сложил бы вместе
            // начало и конец, а они уже разные
            let run = [];
            const end = () => { if (run.length >= NEAR_MIN) groups.push(run.map((a) => ({ k: a.key, s: a.s }))); };
            for (let i = from; to - from >= NEAR_MIN && i < to; i++) {
                const a = list[i];
                const next = list.slice(i + 1, Math.min(to, i + 1 + BATCH));
                if (run.length && await both(run.at(-1), a, next) && (run.length === 1 || await both(run[0], a, next))) run.push(a);
                else { end(); run = [a]; }
                if (!alive()) return null;
                const keep = new Set([run[0], a, ...next].flatMap((x) => [x.cover, ...x.names]));
                for (const n of have.keys()) if (!keep.has(n)) have.delete(n);
            }
            end();
            from = to;
        }
        have.clear();
    }
    return { groups, pairs, miss };
}

module.exports = { nearGroups, nearTiles, nearCount, signOf, pixels, pic, measure, isNear, KINDS, NEAR_MIN, NEAR_REV, W, H };
