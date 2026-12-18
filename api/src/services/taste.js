// Журнал вкуса и лента «По вкусу». Журнал — что человек сам смотрел в галерее: кадр, открытый дольше четырёх секунд, «Похожие»,
// сердечко. Он только его: хранится в базе этого сервера, в копию библиотеки не идёт (routes/backup.js), никуда не уходит.
// Лента «По вкусу» берёт из журнала несколько «центров» (сжатые векторы кадров, которые человек смотрел) и ставит впереди игры,
// чьи рисунки похожи хоть на один центр. Модель и нейросети не зовём: векторы уже посчитал разбор (gallery.js, searchData).
//
// Кандидаты — только то, что пропускают оба отсева: отбор обычной Ленты (gallery.feedAlbums) и строгое правило новых мест
//. Кадр журнала вне строгой карты в расчёт не
// идёт: лента не должна тянуться к тому, что нельзя показывать, и миниатюры «почему» берутся только из пула
const gameAccess = require('./gameAccess.js');
const personal = require('./personal.js');
const { shownTitle } = require('../utils/title.js');

// Вкус считается набранным с двенадцати отметок: на меньшем «похожее» — случайность одного вечера (решение владельца)
const NEED = 12;
// Круг — десять глав, семь по вкусу и три наугад (места 3, 6, 9): без «наугад» лента застревала бы на одном
const ROUND = 10;
const TASTE_SHARE = 0.7;
// Вес отметки: сердечко — человек сам сказал «нравится», «Похожие» — искал такое, просмотр — слабее всего
const WEIGHT = { look: 1, similar: 2, heart: 3 };
const KINDS = Object.keys(WEIGHT);
// Тот же кадр, открытый снова в течение десяти минут, второй раз не считается: иначе один вечер перед одним кадром набирал бы вкус
const REPEAT_MS = 10 * 60 * 1000;
const MAX_ROWS = 5000;
const HALF_LIFE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
// Сколько строк журнала идёт в центры вкуса; дальше — самые тяжёлые
const USE_ROWS = 400;
// Кадров главы в ленте (как FEED_FRAMES в gallery.js) и кадров альбома, которые считаем по вектору
const PER = 4;
const ALBUM_FRAMES = 3;
const FRAME_SIZE_READS = 8;
// Один кадр в журнале считается не больше трёх раз
const MAX_REPEATS = 3;
const SEEN_MAX = 60;
const TOP_GAMES = 3;

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const tick = () => new Promise((resolve) => setImmediate(resolve));

// Вектор строки поиска в виде единичного Float32 (в searchData они Int8 без нормы). null — нулевой
function unit(data, row) {
    const size = data.names.length ? data.mat.length / data.names.length : 0;
    if (!size || row < 0) return null;
    const out = new Float32Array(size);
    let sum = 0;
    for (let i = 0; i < size; i++) { const v = data.mat[row * size + i]; out[i] = v; sum += v * v; }
    if (!sum) return null;
    const k = 1 / Math.sqrt(sum);
    for (let i = 0; i < size; i++) out[i] *= k;
    return out;
}
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

function createTaste({ db, gallery, strict, now = Date.now, rng = Math.random, maxRows = MAX_ROWS }) {
    const sql = () => db.get();
    const idOf = (person) => personal.other(person)?.id || 'owner';

    // ---- Журнал ----
    async function remembers(person) {
        const row = await sql().get('SELECT off FROM taste_prefs WHERE user_id = ?', [idOf(person)]);
        return !row?.off;
    }
    async function setRemember(person, on) {
        await sql().run('INSERT OR REPLACE INTO taste_prefs (user_id, off, at) VALUES (?, ?, ?)', [idOf(person), on ? 0 : 1, now()]);
        return on;
    }

    // → { ok: true } | { ok: false, why: 'off' | 'kind' }
    async function mark(person, game, file, kind) {
        if (!KINDS.includes(kind)) return { ok: false, why: 'kind' };
        const user = idOf(person);
        if (!(await remembers(person))) return { ok: false, why: 'off' };
        const at = now();
        const row = await sql().get('SELECT at FROM taste_log WHERE user_id = ? AND game_id = ? AND file = ? AND kind = ?', [user, game, file, kind]);
        if (!row) await sql().run('INSERT INTO taste_log (user_id, game_id, file, kind, n, first_at, at) VALUES (?, ?, ?, ?, 1, ?, ?)', [user, game, file, kind, at, at]);
        else if (at - row.at >= REPEAT_MS) await sql().run('UPDATE taste_log SET n = n + 1, at = ? WHERE user_id = ? AND game_id = ? AND file = ? AND kind = ?', [at, user, game, file, kind]);
        // Подрезка не на каждую отметку: чаще раза в полсотни она не нужна, а запрос не бесплатный.
        // Сначала уходят просмотры (самая слабая отметка), и только потом — старые сердечки и «Похожие»: иначе человек, пролиставший
        // пять тысяч кадров, тихо терял бы то, что сам отметил сильнее всего
        if (rng() < 0.02) {
            await sql().run(`DELETE FROM taste_log WHERE user_id = ? AND rowid NOT IN (SELECT rowid FROM taste_log WHERE user_id = ? ORDER BY (kind = 'look') ASC, at DESC, rowid DESC LIMIT ?)`, [user, user, maxRows]);
        }
        return { ok: true };
    }

    // Сердечко сняли — отметки больше нет
    async function unmark(person, game, files, kind) {
        if (!files.length) return;
        await sql().run(`DELETE FROM taste_log WHERE user_id = ? AND game_id = ? AND kind = ? AND file IN (${files.map(() => '?').join(', ')})`, [idOf(person), game, kind, ...files]);
    }

    async function erase(person) {
        const r = await sql().run('DELETE FROM taste_log WHERE user_id = ?', [idOf(person)]);
        return r.changes || 0;
    }

    async function summary(person, allowed = null) {
        const user = idOf(person);
        const marks = { look: 0, similar: 0, heart: 0 };
        for (const r of await sql().all('SELECT kind, SUM(n) AS n FROM taste_log WHERE user_id = ? GROUP BY kind', [user])) if (r.kind in marks) marks[r.kind] = r.n;
        const total = marks.look + marks.similar + marks.heart;
        const first = (await sql().get('SELECT MIN(first_at) AS at FROM taste_log WHERE user_id = ?', [user]))?.at || 0;
        const rows = await sql().all(`SELECT g.id, g.title, g.meta_locked, g.link, SUM(t.n) AS n FROM taste_log t JOIN games g ON g.id = t.game_id AND g.shelved_at = 0
            WHERE t.user_id = ? GROUP BY g.id ORDER BY n DESC, g.id`, [user]);
        const top = gameAccess.only(allowed, rows, (r) => r.id).slice(0, TOP_GAMES).map((r) => ({ id: r.id, title: shownTitle(r).title || r.id }));
        return { remember: await remembers(person), marks, total, need: NEED, first, top };
    }

    // ---- Кандидаты ----
    // → Map id → { id, albums: [{ key, w, h, i, frames: [{ file, row }] }], ok: Set(файлы пула), data }
    // Кадры альбома — только из строгой карты; игра без карты (null) в пул не идёт вовсе.
    // vectors — читать ли векторы разбора (searchData): нужны только когда вкус набран; пока нет, файлы разбора всех игр на каждый
    // запрос ленты не поднимаем
    async function pool(ids, { hide = [], tags: need = [], not = [] } = {}, { vectors = true } = {}) {
        const names = hide.length || need.length || not.length ? await gallery.tags.list().catch(() => null) : null;
        const hidden = new Set(names ? [...hide, ...not].map((n) => names.indexOf(n)).filter((t) => t >= 0) : []);
        const needIdx = names ? [...new Set(need.map((n) => names.indexOf(n)))] : [];
        const out = new Map();
        if (need.length && (!names || needIdx.includes(-1))) return out;
        const least = need.length || not.length ? 1 : 2;
        for (const id of ids) {
            const map = await strict.of(id).catch(() => null);
            const albums = map && map.size ? await gallery.feedAlbums(id).catch(() => null) : null;
            if (albums) {
                const data = vectors ? await gallery.searchData(id).catch(() => null) : null;
                const rows = new Map(data ? data.names.map((n, r) => [n, r]) : []);
                const taken = new Set();
                const list = [];
                const ok = new Set();
                albums.forEach((a, i) => {
                    if (!map.has(a.frames[0].file)) return;
                    const frames = [];
                    for (const f of a.frames) {
                        if (frames.length >= ALBUM_FRAMES) break;
                        if (taken.has(f.file) || !map.has(f.file) || f.t.some((t) => hidden.has(t)) || !needIdx.every((t) => f.t.includes(t))) continue;
                        frames.push({ file: f.file, row: rows.has(f.file) ? rows.get(f.file) : -1 });
                    }
                    if (!frames.length) return;
                    for (const f of frames) { taken.add(f.file); ok.add(f.file); }
                    list.push({ key: a.key, w: a.w, h: a.h, i, frames });
                });
                if (list.length >= least) out.set(id, { id, albums: list, ok, data });
            }
            await tick();
        }
        return out;
    }

    // ---- Центры вкуса ----
    // Строки журнала человека по играм ленты: кадр в строгой карте, у кадра есть вектор. → [{ game, file, v, w, kind }] по убыванию веса
    async function journal(user, ids) {
        const allowed = new Set(ids);
        const at = now();
        const rows = (await sql().all('SELECT game_id, file, kind, n, at FROM taste_log WHERE user_id = ?', [user])).filter((r) => allowed.has(r.game_id));
        const by = new Map();
        for (const r of rows) {
            const age = Math.max(0, at - r.at) / DAY_MS;
            const w = WEIGHT[r.kind] * Math.min(r.n, MAX_REPEATS) * 0.5 ** (age / HALF_LIFE_DAYS);
            const key = `${r.game_id}\n${r.file}`;
            const hit = by.get(key) || { game: r.game_id, file: r.file, w: 0, kind: r.kind, top: 0 };
            hit.w += w;
            // «Вид» кадра — сильнейший из его отметок (одна и та же сила — сердечко важнее)
            if (w > hit.top || (w === hit.top && WEIGHT[r.kind] > WEIGHT[hit.kind])) { hit.top = w; hit.kind = r.kind; }
            by.set(key, hit);
        }
        const heavy = [...by.values()].sort((a, b) => b.w - a.w || cmp(a.game + a.file, b.game + b.file)).slice(0, USE_ROWS * 2);
        const out = [];
        const maps = new Map();
        for (const h of heavy) {
            if (!maps.has(h.game)) maps.set(h.game, { map: await strict.of(h.game).catch(() => null), data: await gallery.searchData(h.game).catch(() => null) });
            const { map, data } = maps.get(h.game);
            if (!map || !data || !map.has(h.file)) continue;
            const v = unit(data, data.names.indexOf(h.file));
            if (v) out.push({ game: h.game, file: h.file, v, w: h.w, kind: h.kind });
            if (out.length >= USE_ROWS) break;
            if (out.length % 50 === 0) await tick();
        }
        return out;
    }

    // Сферические k-средние на единичных векторах. Первый центр — самый тяжёлый кадр, следующие — дальше всего от выбранных
    function centersOf(rows) {
        if (!rows.length) return [];
        const k = Math.min(rows.length, rows.length < 30 ? 2 : rows.length < 80 ? 3 : 4);
        const centers = [rows[0].v];
        while (centers.length < k) {
            let best = null;
            let bestScore = -1;
            for (const r of rows) {
                const s = r.w * (1 - Math.max(...centers.map((c) => dot(c, r.v))));
                if (s > bestScore) { bestScore = s; best = r; }
            }
            if (!best || bestScore <= 0) break;
            centers.push(best.v);
        }
        let cs = centers.map((c) => Float32Array.from(c));
        for (let it = 0; it < 6; it++) {
            const sums = cs.map((c) => new Float32Array(c.length));
            for (const r of rows) {
                let at = 0;
                let top = -2;
                cs.forEach((c, j) => { const d = dot(c, r.v); if (d > top) { top = d; at = j; } });
                for (let i = 0; i < r.v.length; i++) sums[at][i] += r.v[i] * r.w;
            }
            cs = cs.map((c, j) => {
                let norm = 0;
                for (const x of sums[j]) norm += x * x;
                if (!norm) return c;
                const kk = 1 / Math.sqrt(norm);
                return sums[j].map((x) => x * kk);
            });
        }
        return cs;
    }

    // ---- Лента ----
    const shuffled = (list) => {
        const a = list.slice();
        for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
        return a;
    };
    // Как feedGames: до PER рисунков равномерно по игре, каждый раз с другого места
    const evenly = (albums) => {
        const n = Math.min(PER, albums.length);
        const step = albums.length / n;
        const shift = rng() * step;
        return Array.from({ length: n }, (_, k) => albums[Math.min(albums.length - 1, Math.floor(k * step + shift))]);
    };

    // → { ready, marks, need, remember, round: { taste, random }, games: [{ id, total, frames: [{ file, w, h, key }], pick?, why? }] }
    async function feed(person, ids, { hide = [], tags = [], not = [], seen = [] } = {}) {
        const user = idOf(person);
        const remember = await remembers(person);
        const marks = (await sql().get('SELECT COALESCE(SUM(n), 0) AS n FROM taste_log WHERE user_id = ?', [user])).n;
        const games = await pool(ids, { hide, tags, not }, { vectors: marks >= NEED });
        const rows = marks >= NEED ? await journal(user, ids) : [];
        const centers = centersOf(rows);
        const ready = marks >= NEED && centers.length > 0;
        const head = { ready, marks, need: NEED, remember };

        const chapters = [];
        if (!ready) {
            for (const g of shuffled([...games.values()])) {
                chapters.push({ id: g.id, total: g.albums.length, picked: evenly(g.albums).map((a) => ({ a, f: a.frames[0] })) });
            }
            return finish(head, chapters, { taste: 0, random: chapters.length });
        }

        // Счёт альбома — лучшее сходство его кадров с любым центром; игры — среднее трёх лучших альбомов
        const scored = [];
        for (const g of games.values()) {
            const albums = g.albums.map((a) => {
                let best = -2;
                let at = 0;
                let frame = a.frames[0];
                for (const f of a.frames) {
                    const v = f.row >= 0 ? unit(g.data, f.row) : null;
                    if (!v) continue;
                    centers.forEach((c, j) => { const d = dot(c, v); if (d > best) { best = d; at = j; frame = f; } });
                }
                return { a, score: best, center: at, f: frame };
            });
            const top = albums.filter((x) => x.score > -2).sort((x, y) => y.score - x.score).slice(0, 3);
            if (!top.length) continue;
            scored.push({ g, albums, score: top.reduce((s, x) => s + x.score, 0) / top.length, center: top[0].center });
            await tick();
        }
        const n = Math.min(ROUND, games.size);
        const places = [];
        for (let i = 2; i < n; i += 3) places.push(i);
        const randomAt = new Set(places.slice(0, n - Math.round(TASTE_SHARE * n)));
        const wantTaste = n - randomAt.size;
        const seenSet = new Set(seen.slice(-SEEN_MAX));
        const fresh = (list) => list.filter((x) => !seenSet.has(x.g.id));
        const byScore = scored.slice().sort((a, b) => b.score - a.score || cmp(a.g.id, b.g.id));
        // Среди незнакомых по кругам — топ 2T, из них T случайных; не хватило — добираем из показанных
        let tastePicks = shuffled(fresh(byScore).slice(0, wantTaste * 2)).slice(0, wantTaste);
        if (tastePicks.length < wantTaste) tastePicks.push(...byScore.filter((x) => !tastePicks.includes(x)).slice(0, wantTaste - tastePicks.length));
        tastePicks = tastePicks.sort((a, b) => b.score - a.score);
        const used = new Set(tastePicks.map((x) => x.g.id));
        const rest = [...games.values()].filter((g) => !used.has(g.id));
        const randoms = [...shuffled(rest.filter((g) => !seenSet.has(g.id))), ...shuffled(rest.filter((g) => seenSet.has(g.id)))].slice(0, randomAt.size);

        let ti = 0;
        let ri = 0;
        for (let i = 0; i < n; i++) {
            if (randomAt.has(i) && ri < randoms.length) {
                const g = randoms[ri++];
                chapters.push({ id: g.id, total: g.albums.length, pick: 'random', picked: evenly(g.albums).map((a) => ({ a, f: a.frames[0] })) });
            } else if (ti < tastePicks.length) {
                const s = tastePicks[ti++];
                const best = s.albums.filter((x) => x.score > -2).sort((x, y) => y.score - x.score).slice(0, 2 * PER);
                const chosen = shuffled(best).slice(0, PER).sort((x, y) => x.a.i - y.a.i);
                chapters.push({ id: s.g.id, total: s.g.albums.length, pick: 'taste', picked: chosen.map((x) => ({ a: x.a, f: x.f })), center: s.center });
            }
        }
        // «Почему»: кадры журнала у центра, который дал игре лучший счёт; только те, что есть в пуле (прошли оба отсева)
        for (const c of chapters) {
            if (c.pick !== 'taste') continue;
            const mine = rows.filter((r) => games.get(r.game)?.ok.has(r.file))
                .map((r) => ({ r, d: dot(centers[c.center], r.v) })).sort((a, b) => b.d - a.d);
            c.why = mine.slice(0, 3).map(({ r }) => ({ game: r.game, file: r.file, kind: r.kind }));
        }
        return finish(head, chapters, { taste: chapters.filter((c) => c.pick === 'taste').length, random: chapters.filter((c) => c.pick === 'random').length });
    }

    // Размеры кадров — по заголовку файла, FRAME_SIZE_READS разом (как у обычной ленты); нет размера — размер альбома
    async function finish(head, chapters, round) {
        const jobs = chapters.flatMap((c) => c.picked.map((p, i) => ({ c, p, i })));
        const frames = new Map(chapters.map((c) => [c, c.picked.map(({ a, f }) => ({ file: f.file, w: a.w, h: a.h, key: a.key }))]));
        let next = 0;
        const reader = async () => {
            while (next < jobs.length) {
                const { c, p, i } = jobs[next++];
                const own = await gallery.frameSize(c.id, p.f.file).catch(() => null);
                if (own) frames.get(c)[i] = { ...frames.get(c)[i], w: own.w, h: own.h };
            }
        };
        await Promise.all(Array.from({ length: Math.min(FRAME_SIZE_READS, jobs.length) }, reader));
        return {
            ...head, round,
            games: chapters.map((c) => ({ id: c.id, total: c.total, frames: frames.get(c), ...(c.pick ? { pick: c.pick } : {}), ...(c.why ? { why: c.why } : {}) })),
        };
    }

    return { mark, unmark, erase, summary, remembers, setRemember, pool, feed };
}

module.exports = { createTaste, NEED, ROUND, WEIGHT, REPEAT_MS, MAX_ROWS, SEEN_MAX };
