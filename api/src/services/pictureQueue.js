// «Очередь разбора» в «Настройках» (маршрут GET /api/pictures/queue, server.js): что разбор делает прямо сейчас. Здесь —
// сырые данные без имён и без «Не показывать»: их добавляет маршрут. Ничего не считает и не создаёт, только смотрит на то,
// что проходы picturePass, visionPass и facePass уже держат в памяти, и на доску работ (pictureWork.js). Миниатюр не делаем:
// у каждого кадра только флаг «миниатюра уже есть», а плитка без неё пустая
const RECENT = 20;           // последние готовые кадры
const NEXT = 8;              // следующие кадры текущей игры
const WAITING_FRAMES = 8;    // кадры ждущих игр (первые две) в окне
const WORK_MAX = 12;         // кадров текущей игры в работе в ответе: остальные — числом
const WORK_OTHER = 8;        // кадров в работе у других игр (векторы на следующей игре, лица, распознавание)
const GAMES_MAX = 100;
const DONE_MAX = 30;
const RATE_MS = 5 * 60 * 1000;
const RATE_MIN_MS = 15 * 1000;   // скорость меньше чем за 15 с не меряем: первые кадры дали бы «около 1 мин» вместо часа
const RATE_MIN_FRAMES = 3;
const SCAN_MAX = 300;        // сколько кадров вперёд смотрим в поисках ещё не разобранных
const WAITING_TTL = 60 * 1000;   // первые кадры без ответа у ждущей игры ищутся по файлам ответов — не чаще раза в минуту
const LAST = Number.MAX_SAFE_INTEGER;

class PictureQueueLog {
    constructor(host) {
        this.host = host;
        this.recent = [];      // [{ game, rel, by, at }], свежие впереди; by — 'server' или id помощника
        this.waiting = new Map();   // игра → { at, rels }: её первые кадры без ответа (waitingFrames)
        // Готовые ответы помощников: доска сообщает их пачками
        host.work.on('accepted', ({ helper, rows }) => {
            for (const r of rows) if (r.rel && r.kinds & 3) this.note(r.game, r.rel, helper);
        });
    }

    reset() { this.recent = []; this.waiting.clear(); }

    note(game, rel, by) {
        const i = this.recent.findIndex((r) => r.game === game && r.rel === rel);
        if (i >= 0) return;
        this.recent.unshift({ game, rel, by, at: Date.now() });
        if (this.recent.length > RECENT) this.recent.length = RECENT;
    }

    // Кадр, который сервер считает сам (не помощник): запоминаем его, пока идёт, и в готовые, когда кончил. q — очередь вида
    // (runPictures); без неё (проход начат открытием галереи) — просто считаем
    // fn получает mark(): его зовут, когда кадр взял очередь кадров (pictureTurn). До этого кадр ждёт и «в работе» не показан:
    // в «Тихо» иначе в работе стояло бы по кадру от каждой очереди, хотя считает одна
    async own(q, kind, game, rel, fn) {
        const mark = () => { if (q) q.rel = rel; };
        let res;
        try { res = await fn(mark); } finally { if (q && q.rel === rel) q.rel = null; }
        if (q && res === undefined && kind !== 'faces') this.note(game, rel, 'server');
        return res;
    }

    // Кадров в минуту у очереди q — по отметкам кадров, что пошли в счёт (gallery.js, passTick: свои кадры сервера и ответы помощника
    // одинаково), за последние 5 мин. Отметок меньше трёх или первая моложе 15 с — скорость ещё неизвестна (0). Встал разбор —
    // отметки стареют, и скорость падает сама
    rateOf(q) {
        const now = Date.now();
        const stamps = (q?.stamps || []).filter((t) => now - t <= RATE_MS);
        if (stamps.length < RATE_MIN_FRAMES) return 0;
        const span = now - stamps[0];
        if (span < RATE_MIN_MS) return 0;
        return Math.round((stamps.length * 60 * 1000) / span);
    }

    async frame(game, rel) {
        return { game, file: rel, thumb: await this.host.hasThumb(game, rel).catch(() => false) };
    }

    // Следующие кадры игры прохода cur: сначала те, что проход уже отдал на доску, а помощник их ещё не взял (ждут миниатюры или
    // своей аренды), потом — впереди прохода и ещё без ответа. Ключ кадра — как в проходе (cur.keyOf). busy — кадры этой игры,
    // что уже «в работе»
    async next(cur, busy) {
        if (!cur) return [];
        const out = [];
        for (const p of cur.pending) {
            if (out.length >= NEXT) break;
            if (!p.handle.done && !busy.has(p.rel) && !out.includes(p.rel)) out.push(p.rel);
        }
        const given = new Set(cur.pending.map((p) => p.rel));
        const end = Math.min(cur.frames.length, cur.at + 1 + SCAN_MAX);
        for (let i = cur.at + 1; i < end && out.length < NEXT; i++) {
            const rel = cur.frames[i];
            if (given.has(rel) || busy.has(rel)) continue;
            const key = await cur.keyOf(rel);
            if (cur.items[key] !== undefined || cur.ready?.[key]) continue;
            out.push(rel);
        }
        return Promise.all(out.map((rel) => this.frame(cur.game, rel)));
    }

    // Первые кадры ждущей игры, у которых ещё нет ответа (окно, две игры после текущей): у игры, где добавилось два кадра, это они,
    // а не давно разобранное начало. Ищутся по файлам ответов (pictureTodoFrames) — раз в WAITING_TTL на игру
    async waitingFrames(id) {
        const had = this.waiting.get(id);
        if (had && Date.now() - had.at < WAITING_TTL) return had.rels;
        const rels = await this.host.pictureTodoFrames(id, WAITING_FRAMES).catch(() => []);
        this.waiting.set(id, { at: Date.now(), rels });
        return rels;
    }

    // → null, пока разбор не идёт; иначе { left, total, rate, eta, game, games, gamesCount, finished, finishedCount, work,
    // workTotal, workNow, by, recent, next, helpers, faces }. Кадры — { game, file, thumb }; eta — минуты или null, пока скорость
    // неизвестна. left и total — кадры прохода (pictureStatus().frames): кадр готов, когда у него есть и вектор, и теги
    async view() {
        const host = this.host;
        const pass = host.pictureStatus();
        const queue = host.pictureQueue;
        if (!pass || !queue) return null;
        const kinds = [queue.embeds, queue.tags];
        // Главная очередь — теги, пока у них есть игры: они медленнее (сервер ~1,2 с на кадр против ~0,35 с у векторов), и по ним текущая
        // игра, порядок игр и «следующие». Выбор не скачет от опроса к опросу, а векторы на другой игре видны в своей группе окна
        const lead = queue.tags.game || queue.tags.ids.length ? queue.tags : queue.embeds;
        const other = lead === queue.tags ? queue.embeds : queue.tags;
        const sizeOf = (id) => kinds.map((k) => k.sizes?.get(id)).find((n) => n !== undefined);
        // Сколько кадров игры ждут: у каждой очереди своё, берём большее; не посчитана ещё — все кадры
        const leftOf = (id) => Math.max(...kinds.map((k) => {
            const n = k.todo?.get(id);
            if (n !== undefined) return n;
            return k.game === id || k.ids.includes(id) ? (sizeOf(id) || 0) : 0;
        }));
        const now = lead.game || null;
        const order = [...new Set([now, other.game, ...lead.ids, ...other.ids].filter(Boolean))];
        const open = order.filter((id) => id === now || leftOf(id) > 0);
        const game = (id) => {
            const total = sizeOf(id) ?? null;
            return { id, now: id === now, total, done: total === null ? 0 : Math.max(0, total - leftOf(id)) };
        };
        const games = open.slice(0, GAMES_MAX).map(game);
        // Ждущим играм (две первые после текущей) — их первые кадры без ответа для окна
        const lead2 = games.filter((g) => !g.now).slice(0, 2);
        for (const g of lead2) g.frames = await Promise.all((await this.waitingFrames(g.id)).map((rel) => this.frame(g.id, rel)));
        for (const id of [...this.waiting.keys()]) if (!lead2.some((g) => g.id === id)) this.waiting.delete(id);
        const finishedAll = queue.finished || [];
        const finished = finishedAll.slice(-DONE_MAX).reverse().map((id) => ({ id, total: sizeOf(id) ?? null }));
        // В работе: свои кадры сервера (по очередям), образец, что сервер распознаёт, аренды помощников и то, что сервер готовит им
        const work = [];
        const add = (g, rel, kind, where, id = LAST) => {
            const w = work.find((x) => x.game === g && x.file === rel && x.where === where);
            if (w) { if (!w.kinds.includes(kind)) w.kinds.push(kind); } else work.push({ game: g, file: rel, kinds: [kind], where, id });
        };
        for (const k of ['embeds', 'tags', 'faces']) {
            const q = queue[k];
            if (q?.rel && q.game) add(q.game, q.rel, k, 'server');
            if (q?.judging && q.game) add(q.game, q.judging, 'scenes', 'server');
        }
        for (const w of host.work.inWork()) for (const k of w.kinds) add(w.game, w.rel, k, w.helper || 'server', w.id);
        // Первыми — кадры текущей игры: у помощника по порядку работ (он их так и считает), за ними свои кадры сервера, потом то, что
        // сервер готовит помощнику. Кадры других игр — после: под именем текущей им не место, в окне у них свои группы
        const rank = (w) => (w.game === now ? 0 : 3) + (w.where !== 'server' ? 0 : w.kinds.includes('prep') ? 2 : 1);
        work.sort((a, b) => rank(a) - rank(b) || a.id - b.id);
        const by = {};
        for (const w of work) by[w.where] = (by[w.where] || 0) + 1;
        const mine = work.filter((w) => w.game === now);
        const pick = [...mine.slice(0, WORK_MAX), ...work.filter((w) => w.game !== now).slice(0, WORK_OTHER)];
        const shown = await Promise.all(pick.map(async (w) => ({ ...(await this.frame(w.game, w.file)), kinds: w.kinds, where: w.where })));
        // Срок — у очереди, что кончит позже, по её собственной скорости. Остаток есть, а скорость не замерена — срока нет совсем:
        // лучше без него, чем выдуманный
        let eta = null;
        let rate = 0;
        let unknown = false;
        for (const q of kinds) {
            const left = [...q.todo.values()].reduce((a, b) => a + b, 0);
            if (!left) continue;
            const r = this.rateOf(q);
            if (!r) { unknown = true; continue; }
            const m = Math.max(1, Math.ceil(left / r));
            if (eta === null || m > eta) { eta = m; rate = r; }
        }
        if (unknown) { eta = null; rate = 0; }
        const helpers = [];
        for (const h of host.work.helpers.values()) if (host.work.stats(h.id)?.online) helpers.push({ id: h.id, name: h.name || '', open: by[h.id] || 0 });
        return {
            left: Math.max(0, pass.frames.total - pass.frames.done), total: pass.frames.total, rate, eta,
            game: now, games, gamesCount: open.length, finished, finishedCount: finishedAll.length,
            work: shown, workTotal: work.length, workNow: mine.length, by,
            recent: await Promise.all(this.recent.map(async (r) => ({ ...(await this.frame(r.game, r.rel)), by: r.by }))),
            next: await this.next(lead.cur?.game === now ? lead.cur : null, new Set(mine.map((w) => w.file))), helpers, faces: pass.faces,
        };
    }
}

module.exports = { PictureQueueLog };
