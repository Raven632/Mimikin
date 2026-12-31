const fsp = require('fs').promises;
const crypto = require('crypto');
const path = require('path');
const { EventEmitter } = require('events');
const { option } = require('../utils/options.js');
const faces = require('./galleryFaces.js');
const { KEEP } = require('./galleryTags.js');
const { Checker, same: sameAnswer, sameFrame } = require('./helperCheck.js');
const compose = require('./sceneCompose.js');
const P = require('../helper/protocol.js');
const { wholeWebp } = require('../utils/wholeWebp.js');
const os = require('os');

// Доска работ разбора картинок: кадры, которые считает не сервер, а помощник — другой компьютер (api/src/routes/helper.js).
// Проходы picturePass/facePass (gallery.js) кладут сюда кадры и ждут ответ; помощник забирает кадры в аренду, возвращает
// сырые ответы моделей, а ответ для файла собирает сервер тем же кодом, что для своего прогона (vision.finish, tags.finish,
// faces.finishRows). Помощников на связи нет — доска молчит, и проходы идут ровно как раньше.
//
// Работа — кадр (игра, ключ кадра): векторы и теги одного кадра сливаются в одну (одна миниатюра, один заход помощника),
// лица — отдельно: им нужен кадр целиком. Состояния: ждёт → готовится (сервер делает миниатюру) → готова → в аренде → сделана.
// Результат для прохода — { value }, { server: true } (считай сам, как раньше) или { cancelled: true } (игру пересобрали
// или разбор выключили)
//
// Склейка кадра (@cg) на помощнике — способность поверх этого. 'compose' — псевдовид на обычной работе (thumb или image, ключ тот
// же, что у разбора кадра: склейка обложки и теги того же кадра — одна работа): ожидатель получает { value: true }, когда нужный
// файл (миниатюра у thumb, кадр у image) лежит на месте. Рецепт (слои, числа, sha256 картинок) готовится на своих местах без ffmpeg
// (plan), кадр приходит отдельным запросом (frameUpload), и в той же аренде помощник считает на нём модели. Сервер иногда склеивает
// тот же кадр сам и сравнивает (verifyFrame): ответы проверяемого кадра ждут вердикта. Включает склейку composeGate по caps помощника;
// выключена — помощник считает только модели, как до склейки

// Помощник «на связи», если от него был запрос за последние 60 с; пока он на связи, сервер моделей для проходов не гоняет
const LINK_MS = 60 * 1000;
const FIRST_LEASE = 4;                 // первая аренда нового помощника: скорость ещё неизвестна
const MAX_LEASE = 64;
const OPEN_LEASES = 2;                 // одна считается, вторая качается
const GATHER_MS = 3000;                // аренда ждёт добора, но не дольше 3 с после первого готового кадра
const LEASE_BYTES = 32 * 1024 * 1024;
const BUFFER_MIN = 8;
const BUFFER_MAX = 256;
const BUFFER_BYTES = 64 * 1024 * 1024; // готовые миниатюры; у лиц в буфере только ссылка, кадр читается при выдаче
const BUFFER_SECONDS = 20;
const FACE_WINDOW = 16;                // кадры лиц идут секунды: окно им нужно меньше
const TTL_BASE = 30 * 1000;
const FRAME_MS_MAX = 10 * 60 * 1000;     // больше этого на кадр помощнику не верим: ключ с took=1e12 не должен давать вечную аренду
const TTL_MAX = 30 * 60 * 1000;
const ATTEMPTS = 2;                    // после двух неудач у помощников кадр считает сервер
const CLOSED_MS = 10 * 60 * 1000;      // истёкшая и закрытая аренда помнится: поздний ответ ещё примется, а повторный получит late, а не 410
const SWEEP_MS = 2000;
// Сколько мс на кадр, пока скорость помощника не замерена: видеокарта или процессор, миниатюра или кадр лица
const GUESS = { gpu: { thumb: 500, image: 2000, frame: 1500 }, cpu: { thumb: 2000, image: 6000, frame: 4000 } };
const MASK = { embeds: 1, tags: 2, faces: 4, compose: 8 };
const KINDS = ['embeds', 'tags', 'faces'];
const PLAN_SLOTS = 4;                     // рецептов сразу: без ffmpeg, только чтение и sha256
const LEASE_BLOB_BYTES = 12 * 1024 ** 2;  // новых картинок слоёв на аренду; первое задание — всегда
const DISK_MIN = 2 * 1024 ** 3;           // свободно меньше — склеек помощнику не даём (statfs раз в 30 с)
const DISK_CHECK_MS = 30 * 1000;
const DISK_PAUSE_MS = 10 * 60 * 1000;     // после ENOSPC при записи кадра
const VERIFY_MS = 5 * 60 * 1000;          // сверка дольше — вердикта нет, ответы принимаются
const SUSPECTS_MAX = 400;                 // кадров с последней удачной сверки, что снимаются при отключении склейки
const EMPTY = Buffer.alloc(0);
const SCAN_MAX = 64;                      // работ в начале очереди, которые pump просматривает
// Страховка (rescue). STALL_MS — сколько работа доски может стоять без движения, дальше её считает сервер. Честно медленный помощник на
// процессоре укладывается: дольше 5 мин он не считает ни один кадр (jobMs в helper/procs.js), а впереди у него — не больше аренды из
// четырёх; у аренды с медленным замером срок длиннее — два её TTL, но не больше TTL_MAX. BENCH_MS — столько не даём кадров помощнику, который
// продлевал аренду и за весь срок не прислал ни одного ответа. LEASES_MAX — столько раз кадр уходит в аренду и возвращается ни с чем.
// Тем, кто просто ждёт в очереди, срок двойной: сначала отдаёт место тот, кто его держит, иначе с одним зависшим серверу уходила бы вся
// очередь. Она движется — место работы в ней другое, и срок начинается заново: тысяча обложек у медленного помощника честно ждёт часами
const STALL_MS = 15 * 60 * 1000;
const BENCH_MS = 30 * 60 * 1000;
const LEASES_MAX = 6;
// Чего ждёт работа в этом состоянии — для строки в логе
const WAITS_FOR = { waiting: 'места в очереди', planning: 'рецепта', preparing: 'миниатюры от сервера', ready: 'помощника', leasing: 'чтения кадра в аренду', leased: 'ответа помощника' };

class WorkError extends Error {
    constructor(status, reason, what) { super(reason); this.status = status; this.reason = reason; if (what) this.what = what; }
}

const isNum = Number.isFinite;
const inUnit = (x) => isNum(x) && x >= 0 && x <= 1;

class PictureWork extends EventEmitter {
    // host — GalleryService; deps — то, что объявлено в gallery.js ниже класса и здесь не достать: packEmbed, inBackground, pngSize
    constructor(host, { packEmbed, inBackground, pngSize }) {
        super();
        this.setMaxListeners(0);
        this.host = host;
        this.packEmbed = packEmbed;
        this.inBackground = inBackground;
        this.pngSize = pngSize;
        this.helpers = new Map();      // id → { seen, waiting, gpu, kinds, ms: { thumb, image }, done: [мс], frames, leases: Set, first }
        this.byFrame = new Map();      // `${тип}\n${игра}\n${ключ}` → Set работ, которые ещё не сделаны
        this.queue = [];               // ждут миниатюры
        this.ready = [];               // миниатюра готова, ждут помощника
        this.readyBytes = 0;
        this.preparing = 0;
        this.leases = new Map();
        this.timer = null;
        this.seq = 0;
        this.epoch = 0;
        this.checks = new Checker();   // контрольные кадры (helperCheck.js): какой кадр сверять и когда пора на паузу
        this.planning = 0;             // рецептов готовится сейчас (plan): свои места, без ffmpeg
        this.composing = new Map();    // имя кадра (путь) → работа: замок «этот кадр уже склеивается», без ожидающих
        this.composeOff = new Map();   // помощник → { reason: 'mismatch', code, ffmpeg }: склейка выключена промахами до перезапуска сервера
        this.composeChecks = new Checker({ start: 8, other: 20, early: 1000, earlyRate: 1 / 50, rate: 1 / 100, gap: 200 });   // сверки склеенных кадров
        this.disk = { at: 0, ok: true };   // свободное место под склейки (statfs раз в DISK_CHECK_MS)
        this.diskMin = DISK_MIN;
        this.diskUntil = 0;            // после ENOSPC при записи кадра склеек помощнику не даём до этого времени
        this.clock = () => performance.now();   // часы страховки: сон ноутбука и перевод времени — не простой
        this.stallMs = STALL_MS;
        this.told = { key: '', at: 0 };   // последняя строка страховки в логе: одно и то же не повторяем
    }

    // --- Помощники ---

    // Запрос от помощника (hello, lease, results): он на связи. info — { name, gpu, kinds } из hello
    touch(id, info = {}) {
        let h = this.helpers.get(id);
        if (!h) {
            // compose — склейка включена воротами (composeGate), composeMem — сколько байт на ffmpeg по его же caps, resend — картинки слоёв,
            // которые кэш помощника забыл (придут целиком), suspects — кадры с последней удачной сверки, compare — счёт сверок
            h = {
                id, seen: 0, waiting: 0, gpu: false, kinds: new Set(KINDS), ms: {}, frames: 0, leases: new Set(), first: true,
                compose: false, composeWhy: '', composeMem: 0, composeKey: null, resend: new Set(), suspects: [], compare: { n: 0, exact: 0, pixels: 0, miss: 0 },
            };
            this.helpers.set(id, h);
        }
        h.seen = Date.now();
        if (info.gpu !== undefined) h.gpu = !!info.gpu;
        // hello: помощника перезапустили — прежнее молчание не в счёт
        if (info.name !== undefined) { h.name = info.name; h.benched = 0; }
        if (info.kinds) h.kinds = new Set(info.kinds);
        if (info.compose !== undefined) h.compose = !!info.compose;
        if (info.composeWhy !== undefined) h.composeWhy = info.composeWhy;
        if (info.composeMem !== undefined) h.composeMem = info.composeMem;
        if (info.ffmpegOther !== undefined) this.checks.setOther(id, info.ffmpegOther);
        return h;
    }

    onLink(h) { return h.waiting > 0 || Date.now() - h.seen < LINK_MS; }

    // На связи и не отстранён страховкой (rescue): такому кадры даём
    able(h) { return this.onLink(h) && this.clock() >= (h.benched || 0); }

    // Есть ли помощник на связи (для вида kind — тот, что умеет его считать): тогда проход кладёт кадры на доску
    helping(kind) {
        for (const h of this.helpers.values()) if (this.able(h) && (!kind || h.kinds.has(kind))) return true;
        return false;
    }

    // Сколько мс уходит у помощника на кадр: замер, а до него — по устройству
    perFrame(h, type) { return Math.min(FRAME_MS_MAX, h.ms[type] || GUESS[h.gpu ? 'gpu' : 'cpu'][type]); }

    // Сколько кадров держать в готовности: скорость помощников на связи × 20 с, от 8 до 256
    target() {
        let fps = 0;
        for (const h of this.helpers.values()) if (this.able(h)) fps += 1000 / this.perFrame(h, h.compose ? 'frame' : 'thumb');
        return Math.max(BUFFER_MIN, Math.min(BUFFER_MAX, Math.ceil(fps * BUFFER_SECONDS)));
    }

    // Окно прохода: сколько кадров он держит в работе. Без помощников — один кадр, как всегда
    window(kind) {
        if (!this.helping(kind)) return 1;
        return kind === 'faces' ? Math.min(FACE_WINDOW, this.target()) : this.target();
    }

    // Для «Настроек»: на связи ли, сколько кадров принято с запуска сервера, сколько аренд открыто. Скорость разбора считает сама
    // очередь (pictureQueue.js, по кадрам, что пошли в счёт): ответов помощника на кадр бывает два (векторы и теги отдельно) и лица
    stats(id) {
        const h = this.helpers.get(id);
        if (!h) return null;
        return { online: this.onLink(h), seen: h.seen, frames: h.frames, open: h.leases.size, gpu: h.gpu };
    }

    // Работы доски для «Очереди разбора» в «Настройках»: { id, game, rel, kinds, helper } — в аренде у помощника (helper — его id)
    // и те, что сервер сейчас готовит помощнику (helper null, kinds ['prep']: миниатюра или кадр целиком), по порядку работ.
    // Работы только со склейкой (обложки галереи, образцы распознавания заранее) — не разбор кадров, их здесь нет
    inWork() {
        const out = [];
        for (const set of this.byFrame.values()) {
            for (const w of set) {
                const kinds = [...w.pending].filter((k) => k !== 'compose');
                if (!kinds.length) continue;
                if (w.state === 'leased' && w.lease && !w.lease.closed) out.push({ id: w.id, game: w.game, rel: w.rel, kinds, helper: w.lease.helper });
                else if (w.state === 'preparing') out.push({ id: w.id, game: w.game, rel: w.rel, kinds: ['prep'], helper: null });
            }
        }
        return out.sort((a, b) => a.id - b.id);
    }

    // Ключ отозван или помощник на паузе: его аренды возвращаются в очередь, а сам он забыт
    dropHelper(id) {
        const h = this.helpers.get(id);
        if (!h) return;
        for (const lid of [...h.leases]) this.closeLease(this.leases.get(lid), { penalty: false });
        this.helpers.delete(id);
        this.checks.forget(id);
        this.composeChecks.forget(id);
        this.wake(); // ждущий lease проснётся и увидит, что помощника нет
        this.sweep();
    }

    // --- Кадры от проходов ---

    // Кадр на доску: { promise, done }. promise → { value } | { server: true } | { cancelled: true }. kind 'compose' — склейка кадра
    // (type — что нужно на диске: 'thumb' миниатюра или 'image' сам кадр; ожидатель получает { value: true }, когда оно лежит).
    // first — вперёд очереди (человек открыл галерею, образцы распознавания)
    submit({ game, kind, rel, key, layers = null, type: wanted = null, first = false }) {
        const type = kind === 'compose' ? (wanted === 'image' ? 'image' : 'thumb') : kind === 'faces' ? 'image' : 'thumb';
        const frame = `${type}\n${game}\n${key}`;
        const set = this.byFrame.get(frame) || new Set();
        for (const w of set) if (w.waiters[kind]) return w.waiters[kind].handle;
        let work = [...set].find((w) => ['waiting', 'planning', 'preparing', 'ready'].includes(w.state));
        if (!work) {
            work = {
                id: ++this.seq, frame, type, game, rel, layers, state: 'waiting', attempts: 0, waiters: {}, pending: new Set(), prepared: null, cancelled: false, lease: null,
                // after — имя кадра, которого работа ждёт (его уже склеивают); plan, compose — рецепт; checking, held — сверка кадра и ответы,
                // что её ждут; wrongFrame — сверка кадр отвергла; sourceMiss — кэш помощника уже раз «забыл» картинку; noPlan — рецепт не
                // вышел, готовит сервер
                after: null, plan: null, compose: null, checking: null, held: null, wrongFrame: false, sourceMiss: false, noPlan: false,
            };
            set.add(work);
            this.byFrame.set(frame, set);
            if (first) this.putFirst(work); else this.queue.push(work);
        } else if (first && work.state === 'waiting') {
            this.queue.splice(this.queue.indexOf(work), 1);
            this.putFirst(work);
        }
        const handle = { done: false };
        handle.promise = new Promise((resolve) => { work.waiters[kind] = { resolve, handle }; });
        handle.promise.then((r) => { handle.done = true; handle.result = r; });
        work.pending.add(kind);
        // Кадр уже готов без рецепта: нужный файл лежит, а помощник получит обычное задание — склейку в нём никто бы не закрыл
        if (kind === 'compose' && work.state === 'ready' && !work.compose) this.settle(work, kind, { value: true });
        else if (!this.helping(kind)) this.settle(work, kind, { server: true });
        else { this.wake(); this.pump(); }
        return handle;
    }

    // «Вперёд очереди» — после тех, что встали вперёд раньше: пачка (образцы распознавания, обложки) идёт в том порядке, в каком
    // её подали, а не с конца, иначе судья ждёт первый образец, который делается последним
    putFirst(work) {
        work.first = true;
        let i = 0;
        while (i < this.queue.length && this.queue[i].first) i++;
        this.queue.splice(i, 0, work);
    }

    // Проход закончил или оборвался: кадры, которых он ждал, ему больше не нужны
    release(handles) {
        for (const h of handles) h.abandoned = true;
        for (const set of this.byFrame.values()) {
            for (const w of set) {
                for (const kind of [...w.pending]) if (handles.includes(w.waiters[kind].handle)) this.settle(w, kind, { cancelled: true });
            }
        }
    }

    settle(work, kind, result) {
        const waiter = work.waiters[kind];
        if (!waiter || !work.pending.has(kind)) return;
        work.pending.delete(kind);
        waiter.resolve(result);
        if (!work.pending.size) this.finish(work);
    }

    // Замок кадра снимает тот, кто его поставил (plan): ответ, release() прохода, cancelGame, stop, уход к серверу — всё идёт через finish
    unlock(work) {
        if (work.plan && this.composing.get(work.plan.out) === work) this.composing.delete(work.plan.out);
    }

    finish(work) {
        work.state = 'done';
        this.unlock(work);
        this.unqueue(work);
        const set = this.byFrame.get(work.frame);
        set?.delete(work);
        if (set && !set.size) this.byFrame.delete(work.frame);
        this.pump();
    }

    unqueue(work) {
        const q = this.queue.indexOf(work);
        if (q >= 0) this.queue.splice(q, 1);
        const r = this.ready.indexOf(work);
        if (r >= 0) { this.ready.splice(r, 1); this.readyBytes -= work.prepared?.size || 0; }
    }

    // Игру пересобрали или убрали: её работы сняты, поздние ответы выбрасываются
    cancelGame(game) {
        for (const set of [...this.byFrame.values()]) {
            for (const w of [...set]) {
                if (w.game !== game) continue;
                w.cancelled = true;
                for (const kind of [...w.pending]) this.settle(w, kind, { cancelled: true });
            }
        }
    }

    // Разбор выключили: работы сняты, аренды отозваны (помощник получит 410 и бросит пачку)
    stop() {
        for (const set of [...this.byFrame.values()]) {
            for (const w of [...set]) {
                w.cancelled = true;
                for (const kind of [...w.pending]) this.settle(w, kind, { cancelled: true });
            }
        }
        this.epoch++;
        for (const h of this.helpers.values()) { h.leases.clear(); h.benched = 0; }
        this.leases.clear();
        this.composing.clear();
        this.queue.length = 0;
        this.ready.length = 0;
        this.readyBytes = 0;
        this.applyLanes();
    }

    // --- Подготовка: миниатюры делает сервер, на фоновых местах ---

    // Фоновых мест у очереди миниатюр: «Быстро» — два, иначе одно. Без помощника — как всегда, одно
    applyLanes() {
        const n = this.helping() && option('picture_speed') === 'fast' ? 2 : 1;
        this.host.thumbLane.bgMax = n;
        this.host.sceneLane.bgMax = n;
        return n;
    }

    buffered() { return this.ready.length + this.preparing + this.planning; }

    // Склейка кадра сейчас возможна: на связи помощник со включённой склейкой, который умеет все виды работы, у него хватит памяти на
    // кадр (cost), на диске ≥ diskMin и нет паузы после ENOSPC. Иначе кадр готовит сервер
    composer(kinds, cost = 0) {
        if (!this.diskOk()) return false;
        for (const h of this.helpers.values()) {
            if (!this.able(h) || !h.compose || h.composeMem < cost) continue;
            if ([...kinds].every((k) => h.kinds.has(k))) return true;
        }
        return false;
    }

    // Свободного места хватает? Ответ — по последнему замеру (statfs раз в 30 с, в фоне): pump не ждёт диск
    diskOk() {
        const now = Date.now();
        if (now < this.diskUntil) return false;
        if (now - this.disk.at > DISK_CHECK_MS && this.host.mediaDir) {
            this.disk.at = now;
            fsp.statfs(this.host.mediaDir).then((st) => { this.disk.ok = st.bavail * st.bsize >= this.diskMin; }, () => {});
        }
        return this.disk.ok;
    }

    // Кадр уже склеивается: помощником (замок) или сервером (frameJobs у человека)
    busy(out) { return this.composing.has(out) || !!this.host.frameJobs?.has(out); }

    // Берёт работы из начала очереди (не дальше SCAN_MAX): кадру с рецептом — место рецепта (без ffmpeg), остальному — место сервера.
    // Работа с after ждёт, пока её кадр склеивается; sweep() раз в 2 с зовёт pump снова. «Быстро»: свободное место сервера берёт и
    // кадр @cg (одна своя склейка, как раньше), «Тихо»: склейки разбора делает только помощник
    pump() {
        if (!this.helping()) return;
        const slots = this.applyLanes();
        const fast = option('picture_speed') === 'fast';
        for (const work of this.queue.slice(0, SCAN_MAX)) {
            if (this.preparing >= slots && this.planning >= PLAN_SLOTS) break;
            if (this.buffered() >= this.target() || this.readyBytes >= BUFFER_BYTES) break;
            if (work.after) {
                if (this.busy(work.after)) continue;
                work.after = null;
            }
            const only = [...work.pending].every((k) => k === 'compose');
            const candidate = !work.noPlan && work.rel.startsWith('@cg/') && this.composer(work.pending);
            // Ждёт только склейку, а склеить некому: кадр сделает тот, кто его просил (composeAhead), своим путём. Рецепт не вышел
            // (noPlan — файл уже лежит, слои не прочитать) — готовит сервер, как для других видов
            if (only && !candidate && !work.noPlan) { this.settle(work, 'compose', { server: true }); continue; }
            if (candidate && this.planning < PLAN_SLOTS) { this.unqueue(work); this.plan(work); continue; }
            if (candidate && !fast) continue;
            if (this.preparing < slots) { this.unqueue(work); this.prepare(work); }
        }
    }

    // Место рецепта (planning) или миниатюры (preparing) работа отдаёт сама, а за зависшую — страховка (rescue): ровно один раз
    takeSlot(work, lane) { this[lane]++; work.slot = lane; }
    freeSlot(work) { if (work.slot) { this[work.slot]--; work.slot = null; } }

    // Рецепт кадра: слои, числа и sha256 картинок — без ffmpeg, на своих местах. Дальше работа ждёт помощника в ready, а сервер
    // склеивает не он. 'server' — рецепта нет (не склейка, слоёв не прочитать, лист не нарезался, источников больше предела, кадр
    // тяжелее памяти помощника, нужный файл уже есть): работа идёт обычным путём; 'later' — этот кадр уже склеивают, работа в
    // конец очереди; 'ready' — рецепт готов; 'gone' — работу сняли, пока он готовился
    async plan(work) {
        work.state = 'planning';
        this.takeSlot(work, 'planning');
        let out = 'server';
        try { out = await this.planWork(work); } catch { out = 'server'; } finally { this.freeSlot(work); }
        if (work.state === 'done' || out === 'gone') return this.pump();
        if (out === 'server') { work.noPlan = true; work.state = 'waiting'; this.queue.unshift(work); }
        else if (out === 'later') { work.state = 'waiting'; this.queue.push(work); }
        this.pump();
    }

    async planWork(work) {
        const host = this.host;
        const plan = await host.framePlan(work.game, work.rel);
        if (work.state === 'done') return 'gone';
        if (!plan) return 'server';
        // Нужный файл уже лежит — обычная работа: prepare найдёт его, а ожидатель склейки получит «готово». Миниатюре хватает и готового
        // кадра: другая склейка с теми же слоями (тот же кадр под другим именем) — миниатюра из него дешевле новой склейки
        const have = work.type === 'thumb' ? (await wholeWebp(plan.thumb)) || (await wholeWebp(plan.out)) : await wholeWebp(plan.out);
        if (work.state === 'done') return 'gone';
        if (have) return 'server';
        if (this.busy(plan.out)) { work.after = plan.out; return 'later'; }
        // Кадры меньше FACE_IMAGE_MIN лиц не имеют: ответ пишем сами, помощнику такой кадр незачем
        if (work.pending.has('faces') && Math.min(plan.w, plan.h) < faces.FACE_IMAGE_MIN) {
            this.settle(work, 'faces', { value: faces.finishRows([], plan.w, plan.h, host.tags) });
            if (work.state === 'done') return 'gone';
        }
        const src = await host.frameSources(work.game, plan);
        if (work.state === 'done') return 'gone';
        if (!src || !this.composer(work.pending, src.cost)) return 'server';
        // Пока читали источники, кадр могли начать склеивать: проверка и замок — без await между ними
        if (this.busy(plan.out)) { work.after = plan.out; return 'later'; }
        this.composing.set(plan.out, work);
        work.plan = plan;
        work.compose = src;
        work.prepared = { w: plan.w, h: plan.h, size: 0 };
        work.state = 'ready';
        this.ready.push(work);
        this.emit('ready');
        return 'ready';
    }

    async prepare(work) {
        work.state = 'preparing';
        this.takeSlot(work, 'preparing');
        let got = null;
        try {
            // Тихо — через общий ход кадров (нагрузка около одного ядра), быстро — сразу; фон, чтобы человек в галерее был первым
            got = await this.inBackground(() => this.host.pictureTurn(() => this.make(work))).catch(() => null);
        } finally {
            this.freeSlot(work);
        }
        if (work.state === 'done') return this.pump();
        if (!got || got.server) {
            // Миниатюры нет или кадр не прочитать: решает сервер, своим путём
            for (const kind of [...work.pending]) this.settle(work, kind, { server: true });
        } else {
            // Нужный файл лежит: ожидатель склейки получает «готово»
            if (work.pending.has('compose')) this.settle(work, 'compose', { value: true });
            if (work.state === 'done') return this.pump();
            if (got.value) {
                for (const kind of [...work.pending]) this.settle(work, kind, { value: got.value });
            } else {
                work.prepared = got;
                work.state = 'ready';
                this.ready.push(work);
                this.readyBytes += got.size || 0;
                this.emit('ready');
            }
        }
        this.pump();
    }

    async make(work) {
        if (work.cancelled) return { server: true };
        if (work.type === 'thumb') {
            const file = await this.host.thumb(work.game, work.rel).catch(() => null);
            if (!file) return { server: true };
            const st = await fsp.stat(file).catch(() => null);
            return st ? { file, size: st.size } : { server: true };
        }
        const img = await this.host.image(work.game, work.rel).catch(() => null);
        const dims = img && this.pngSize(img.data);
        if (!dims || !dims.w || !dims.h) return { server: true };
        // Кадры меньше FACE_IMAGE_MIN сервер не отдаёт: лиц там нет, ответ он пишет сам
        if (Math.min(dims.w, dims.h) < faces.FACE_IMAGE_MIN) return { value: faces.finishRows([], dims.w, dims.h, this.host.tags) };
        return { w: dims.w, h: dims.h, size: 0 };
    }

    // --- Аренды ---

    // Подходит ли готовая работа этому помощнику (mine — виды из его запроса): все её виды ему доступны, а если у неё рецепт или ждут
    // склейку — склейка у него включена, виды запроса её называют и кадр влезает в его память
    fits(w, h, mine) {
        if (!this.able(h)) return false;
        if (![...w.pending].filter((k) => k !== 'compose').every((k) => mine.has(k))) return false;
        if (w.compose || w.pending.has('compose')) return mine.has('compose') && h.compose && (!w.compose || w.compose.cost <= h.composeMem);
        return true;
    }

    // Помощник просит кадры: ждёт max готовых, но не дольше GATHER_MS после первого и не дольше waitMs всего. have — Set 16-значных
    // начал sha256 картинок, что у него уже в кэше (protocol.decodeHave): их заново не шлём.
    // → null (нечего дать) или { id, ttl, jobs: [{ n, kinds, type, size, sha256, w, h, data, compose? }], blobs: [{ sha256, size, data }] }.
    // Задание type 'frame' — рецепт кадра (compose): вход пустой, картинки слоёв идут отдельно в blobs
    async lease(id, { max = FIRST_LEASE, kinds, waitMs = 20000, signal, have = null } = {}) {
        const h = this.touch(id);
        if (h.leases.size >= OPEN_LEASES) throw new WorkError(429, 'too-many-leases');
        if (h.waiting) return null;
        const mine = kinds ? new Set(kinds) : h.kinds;
        const want = Math.max(1, Math.min(max, MAX_LEASE, h.first ? FIRST_LEASE : MAX_LEASE));
        const eligible = () => this.ready.filter((w) => this.fits(w, h, mine));
        const start = Date.now();
        let firstAt = 0;
        h.waiting++;
        try {
            for (;;) {
                const n = eligible().length;
                h.seen = Date.now();
                if (n >= want || signal?.aborted) break;
                if (n && !firstAt) firstAt = Date.now();
                const until = Math.min(start + waitMs, firstAt ? firstAt + GATHER_MS : Infinity);
                if (Date.now() >= until) break;
                await this.waitFor(until - Date.now(), signal);
            }
        } finally { h.waiting--; }
        if (signal?.aborted) return null;
        // Пока ждали, ключ могли отозвать или поставить на паузу: запись помощника уже удалена, кадры ему не отдаём
        if (this.helpers.get(id) !== h) return null;
        // Кадры занимаем сразу, до первого await: рядом может просить второй помощник, и тот же кадр уйти в две аренды не должен.
        // Читаем кадры в аренду; не больше 32 МБ на аренду (из них картинок слоёв не больше LEASE_BLOB_BYTES), первый кадр — всегда
        const picked = eligible().slice(0, want);
        for (const work of picked) { this.unqueue(work); work.state = 'leasing'; }
        const lease = { id: crypto.randomBytes(9).toString('hex'), helper: id, jobs: new Map(), created: Date.now(), expires: 0, ttl: 0, closed: false, until: 0 };
        try { return await this.fillLease(h, lease, picked, have); } catch (e) {
            // Аренда не собралась: на доске её нет, и взятые кадры не вернул бы никто. Для них это неудача, как у помощника: после двух — серверу
            for (const work of picked.reverse()) {
                if (work.state !== 'leasing' && (work.state !== 'leased' || work.lease !== lease)) continue;
                work.lease = lease;
                this.failed(work, lease);
            }
            throw e;
        }
    }

    // Аренда из занятых кадров picked: прочитать, что отдаём, и положить на доску
    async fillLease(h, lease, picked, have) {
        // Счётчик выключений — с этого места, а не с начала запроса: он висит до 20 с, и если разбор за это время выключили и включили,
        // кадры уже новые — аренда с прежним счётчиком терялась бы вместе с ними
        const epoch = this.epoch;
        const jobs = [];
        const blobs = [];
        const sent = new Set();      // картинки, что уже положены в эту аренду
        let bytes = 0;
        let blobBytes = 0;
        const back = [];
        for (const work of picked) {
            const got = back.length ? null : await this.read(work, { h, have, sent });
            const added = got ? got.add.reduce((a, b) => a + b.size, 0) : 0;
            if (back.length || (got && jobs.length && (bytes + got.data.length + added > LEASE_BYTES || blobBytes + added > LEASE_BLOB_BYTES))) { back.push(work); continue; }
            if (work.state !== 'leasing') continue;
            if (!got) { for (const kind of [...work.pending]) this.settle(work, kind, { server: true }); continue; }
            bytes += got.data.length + added;
            blobBytes += added;
            for (const b of got.add) { sent.add(b.sha256); h.resend.delete(b.sha256); blobs.push(b); }
            const n = jobs.length;
            work.state = 'leased';
            work.lease = lease;
            work.tries = (work.tries || 0) + 1;
            const kindsOf = [...work.pending].filter((k) => k !== 'compose');
            lease.jobs.set(n, { work, kinds: kindsOf, answered: false, recipe: !!got.recipe, frame: null });
            const plan = work.plan;
            jobs.push({
                n, kinds: kindsOf, type: got.recipe ? 'frame' : work.type, size: got.data.length, sha256: crypto.createHash('sha256').update(got.data).digest('hex'),
                w: work.prepared?.w, h: work.prepared?.h, data: got.data,
                ...(got.recipe ? { compose: { screen: { w: plan.screen.w, h: plan.screen.h }, crop: plan.crop, layers: got.recipe.layers, thumb: { w: plan.tw, h: plan.th }, max: plan.max, cost: got.recipe.cost } } : {}),
            });
        }
        // Не влезло в 32 МБ — обратно в начало очереди
        for (const work of back.reverse()) if (work.state === 'leasing') { work.state = 'ready'; this.ready.unshift(work); this.readyBytes += work.prepared?.size || 0; }
        // Разбор выключили (stop) пока читали кадры: доска уже очищена, аренду не кладём
        if (this.epoch !== epoch) return null;
        if (!jobs.length) return null;
        lease.ttl = this.ttl(h, lease);
        lease.expires = Date.now() + lease.ttl;
        this.leases.set(lease.id, lease);
        h.leases.add(lease.id);
        this.wake();
        this.pump();
        return { id: lease.id, ttl: lease.ttl, jobs, blobs };
    }

    // Что кладём в аренду для работы: { data, add, recipe }. recipe — сам рецепт: пока читали слои, кадр мог доехать от прежней аренды
    // (frameUpload), и у работы его уже нет — помощник склеит ещё раз, а его числа примутся. У рецепта data пустая, а add — картинки
    // слоёв, которых помощник не назвал в have (или назвал, но его кэш их забыл — h.resend) и которых нет в этой аренде; каждая
    // сверена с sha256 из рецепта. null — не
    // прочиталось или файл поменяли с тех пор: работа уйдёт серверу. Нужный файл за это время появился (кадр склеил человек или
    // сервер) — рецепт не нужен: замок снят, дальше обычное задание с байтами миниатюры или кадра
    async read(work, { h = null, have = null, sent = null } = {}) {
        try {
            const recipe = work.compose;
            if (recipe) {
                const plan = work.plan;
                const file = work.type === 'thumb' ? plan.thumb : plan.out;
                if (!(await wholeWebp(file))) {
                    const add = [];
                    for (const src of recipe.sources) {
                        if (sent?.has(src.sha256) || (have?.has(src.sha256.slice(0, 16)) && !h?.resend.has(src.sha256))) continue;
                        const data = await src.read();
                        if (!data || data.length !== src.size || crypto.createHash('sha256').update(data).digest('hex') !== src.sha256) return null;
                        add.push({ sha256: src.sha256, size: data.length, data });
                    }
                    return { data: EMPTY, add, recipe };
                }
                this.unlock(work);
                work.compose = null;
                work.prepared = work.type === 'thumb' ? { file, size: (await fsp.stat(file)).size, w: plan.w, h: plan.h } : { w: plan.w, h: plan.h, size: 0 };
                if (work.pending.has('compose')) this.settle(work, 'compose', { value: true });
                if (work.state === 'done') return { data: EMPTY, add: [] };
            }
            const data = work.type === 'thumb' ? await fsp.readFile(work.prepared.file) : (await this.host.image(work.game, work.rel))?.data || null;
            return data ? { data, add: [] } : null;
        } catch { return null; }
    }

    // Сколько аренда живёт без ответа: 30 с + 3 × ожидаемое время оставшегося, по замеру этого помощника отдельно для миниатюр, лиц
    // и склеек. У задания 'frame' до загрузки кадра — склейка (h.ms.frame), потом — обычное время его вида
    ttl(h, lease) {
        let ms = 0;
        for (const j of lease.jobs.values()) if (!j.answered) ms += this.perFrame(h, j.recipe && !j.frame ? 'frame' : j.work.type);
        return Math.min(TTL_MAX, TTL_BASE + 3 * ms);
    }

    waitFor(ms, signal) {
        return new Promise((resolve) => {
            const done = () => { clearTimeout(t); this.off('ready', done); signal?.removeEventListener('abort', done); resolve(); };
            const t = setTimeout(done, Math.max(1, ms));
            this.once('ready', done);
            signal?.addEventListener('abort', done, { once: true });
        });
    }

    // Ответы помощника, можно частями; каждая часть (и пустая) продлевает аренду. results — уже разобранные числа:
    // { n, error: 'decode' | 'model' | 'compose' | 'source' } или { n, embed?, tags?: { kept, rating, luma }, faces?: [{ box, kept, rating, luma }] }
    // → { accepted, late, rejected: [{ n, reason }], ttl }. 410 — аренды нет (сервер перезапускали, разбор выключали), 404 — чужая
    async results(id, leaseId, { results = [], took } = {}) {
        const lease = this.leases.get(leaseId);
        if (!lease) throw new WorkError(410, 'lease unknown');
        if (lease.helper !== id) throw new WorkError(404, 'lease');
        const h = this.touch(id);
        const out = { accepted: 0, late: 0, rejected: [] };
        const rows = [];
        const sample = new Set();
        const names = this.host.tags.names || await Promise.resolve(this.host.tags.list?.()).catch(() => null);
        for (const r of results) {
            const job = lease.jobs.get(r?.n);
            if (!job) { out.rejected.push({ n: r?.n, reason: 'unknown' }); continue; }
            const work = job.work;
            if (job.answered || work.state === 'done') { job.answered = true; out.late++; continue; }
            if (r.error) {
                job.answered = true;
                if (r.error === 'source' && job.recipe && !job.frame && !work.sourceMiss && work.lease === lease) {
                    // Кэш помощника забыл картинку, о которой он сам говорил «есть»: не его сбой. Первый раз без штрафа, и в
                    // следующей аренде все картинки этого кадра придут целиком; второй раз — как обычная неудача
                    work.sourceMiss = true;
                    for (const src of work.compose?.sources || []) h.resend.add(src.sha256);
                    work.lease = null;
                    work.state = 'ready';
                    this.ready.unshift(work);
                    this.readyBytes += work.prepared?.size || 0;
                    this.emit('ready');
                    continue;
                }
                this.failed(work, lease);
                continue;
            }
            job.answered = true;
            // Рецепт, а кадра от помощника нет (не принят или не прислан) или сверка его уже отвергла, пусть и по другой аренде: его числа ни
            // к чему — на кадре сервера их считает сервер
            if (job.recipe && (!job.frame?.ok || work.wrongFrame)) {
                for (const kind of job.kinds) {
                    if (!work.pending.has(kind)) continue;
                    if (!out.rejected.some((x) => x.n === r.n)) out.rejected.push({ n: r.n, reason: 'frame' });
                    this.settle(work, kind, { server: true });
                }
                // Числа пришли, а кадра нет: ждать его дальше нечего (замок кадра держала бы эта работа вечно) — склеит сервер
                if (!job.frame && work.lease === lease && work.pending.has('compose')) this.settle(work, 'compose', { server: true });
                continue;
            }
            let got = 0;
            let mask = 0;
            const values = {};
            for (const kind of job.kinds) {
                if (!work.pending.has(kind)) continue;
                const value = this.convert(kind, r, work, names);
                if (value === undefined) { out.rejected.push({ n: r.n, reason: kind }); this.settle(work, kind, { server: true }); continue; }
                got++;
                mask |= MASK[kind];
                values[kind] = value;
                // Кадр на сверке: ответы по нему ждут вердикта и проходу не отдаются (verifyFrame решит, кому они)
                if (work.checking) (work.held = work.held || []).push({ kind, value });
                else this.settle(work, kind, { value });
            }
            if (got && this.checks.pick(id, work.type)) this.verify(id, work, values);
            if (got) { out.accepted++; rows.push({ game: work.game, key: work.frame.split('\n').slice(2).join('\n'), kinds: mask, rel: work.rel }); sample.add(job.recipe ? 'frame' : work.type); }
            else if (!out.rejected.some((x) => x.n === r.n)) out.late++;
        }
        // Скорость помощника: время на кадр по его же отчёту, а нет его — по часам сервера
        const n = rows.length;
        if (n) {
            // took — время по стене на эту часть (помощник считает параллельные кадры один раз), с потолком на кадр. И не больше, чем живёт
            // аренда: часы ПК после сна прыгают, а раздутый замер дал бы следующей аренде срок в полчаса. Часы сервера назад — не меньше 1 мс
            const ms = Math.max(1, Math.min(isNum(took) && took > 0 ? took : Date.now() - (lease.last || lease.created), Date.now() - lease.created, n * FRAME_MS_MAX));
            for (const type of sample) h.ms[type] = h.ms[type] ? Math.round(h.ms[type] * 0.7 + (ms / n) * 0.3) : Math.round(ms / n);
            h.first = false;
            h.frames += n;
            h.answeredAt = this.clock();
            this.emit('accepted', { helper: id, rows });
        }
        lease.last = Date.now();
        if ([...lease.jobs.values()].every((j) => j.answered)) this.closeLease(lease, { penalty: false, done: true });
        else if (!lease.closed) { lease.ttl = this.ttl(h, lease); lease.expires = Date.now() + lease.ttl; }
        out.ttl = lease.ttl;
        this.pump();
        return out;
    }

    // Из сырых чисел помощника — значение для файла ответов, тем же кодом, что у своего прогона. undefined — ответ негодный
    convert(kind, r, work, names) {
        const host = this.host;
        try {
            if (kind === 'embeds') {
                const e = r.embed;
                if (!e || e.length !== 512 || !Array.prototype.every.call(e, isNum) || !Array.prototype.some.call(e, (x) => x !== 0)) return undefined;
                const seen = {};
                const score = host.vision.finish(e, seen);
                return score === null || !seen.embed ? undefined : this.packEmbed(seen.embed);
            }
            if (!names) return undefined;
            if (kind === 'tags') return this.rawOk(r.tags, names) ? host.tags.finish(r.tags) : undefined;
            const rows = r.faces;
            if (!Array.isArray(rows) || rows.length > faces.FACES_PER_FRAME) return undefined;
            const { w, h } = work.prepared || {};
            for (const row of rows) {
                const b = row?.box;
                if (!Array.isArray(b) || b.length !== 5 || !b.every(isNum) || b[0] < 0 || b[1] < 0 || b[0] >= w || b[1] >= h || b[2] <= 0 || b[3] <= 0 || !inUnit(b[4])) return undefined;
                if (Math.max(b[2], b[3]) < faces.MIN_FACE || !this.rawOk(row, names, true)) return undefined;
            }
            return faces.finishRows(rows, w, h, host.tags);
        } catch { return undefined; }
    }

    // Сырой ответ разметчика (tags.tagRaw): не больше 1000 пар, номера целые и разные, внутри списка, KEEP ≤ p ≤ 1; рейтинг —
    // четыре числа от 0 до 1 (у лица обязательно), luma — целое 0…255
    rawOk(raw, names, rated = false) {
        if (!raw || !Array.isArray(raw.kept) || raw.kept.length % 2 || raw.kept.length > 2000) return false;
        const seen = new Set();
        for (let i = 0; i < raw.kept.length; i += 2) {
            const k = raw.kept[i];
            const p = raw.kept[i + 1];
            if (!Number.isInteger(k) || k < 0 || k >= names.length || seen.has(k) || !isNum(p) || p < KEEP || p > 1) return false;
            seen.add(k);
        }
        const r = raw.rating;
        if (!Array.isArray(r) || !(r.length === 4 || (!rated && !r.length)) || !r.every(inUnit)) return false;
        return Number.isInteger(raw.luma) && raw.luma >= 0 && raw.luma <= 255;
    }

    // Помощник не осилил кадр (ошибка модели или чтения) или аренда истекла: в начало очереди, а после двух неудач — серверу
    failed(work, lease) {
        if (work.state === 'done' || work.lease !== lease) return;
        work.lease = null;
        if (++work.attempts >= ATTEMPTS) {
            for (const kind of [...work.pending]) this.settle(work, kind, { server: true });
            return;
        }
        work.state = 'ready';
        this.ready.unshift(work);
        this.readyBytes += work.prepared?.size || 0;
        this.emit('ready');
    }

    // Аренда закончилась: помощник вернул, она истекла или все кадры отвечены
    closeLease(lease, { penalty, done = false }) {
        if (!lease || lease.closed) return;
        lease.closed = true;
        lease.until = Date.now() + CLOSED_MS;
        this.helpers.get(lease.helper)?.leases.delete(lease.id);
        if (done) return;
        for (const j of lease.jobs.values()) {
            if (j.answered || j.work.state === 'done' || j.work.lease !== lease) continue;
            if (penalty) this.failed(j.work, lease);
            else {
                // Вернули по доброй воле: кадр без штрафа в начало очереди
                j.work.lease = null;
                j.work.state = 'ready';
                this.ready.unshift(j.work);
                this.readyBytes += j.work.prepared?.size || 0;
            }
        }
        this.emit('ready');
    }

    // Помощник останавливается и возвращает невыполненное
    giveBack(id, leaseId) {
        const lease = this.leases.get(leaseId);
        if (!lease) throw new WorkError(410, 'lease unknown');
        if (lease.helper !== id) throw new WorkError(404, 'lease');
        this.touch(id);
        this.closeLease(lease, { penalty: false });
        this.pump();
        return { returned: [...lease.jobs.values()].filter((j) => !j.answered).length };
    }

    // --- Склейка: кадр от помощника, ворота, сверка со своим кадром ---

    // Ворота склейки у помощника id — в hello и в каждой аренде: после перезапуска сервера доска пустая, а hello помощник не повторяет.
    // c — { compose, ffmpeg, arch } из caps, own — ffmpeg сервера (main.ffmpegInfo). Нет caps.compose — null (старый помощник или
    // MIMIKIN_HELPER_COMPOSE=0: поле в ответ не идёт). Иначе { on, reason?, other }: другой код склейки или формат — 'code'; другие
    // swscale или libwebp (округление пикселей) — 'ffmpeg'; сверки не сошлись раньше — 'mismatch' (с теми же кодом и ffmpeg). Включена
    // с другой строкой версии ffmpeg или архитектурой — other: стартовых сверок больше. Выключена склейка — виды моделей остаются
    composeGate(id, c = {}, own = null) {
        const cc = c.compose;
        if (!cc || typeof cc !== 'object') {
            // Помощник перестал слать caps (перезапущен без склейки, пропал tmpfs): склейку на доске снимаем, его кадры — другим
            if (this.helpers.get(id)?.compose) { this.touch(id, { kinds: KINDS, compose: false }); this.returnFrames(id); }
            return null;
        }
        const ff = c.ffmpeg && typeof c.ffmpeg === 'object' ? c.ffmpeg : null;
        const key = `${ff?.version}|${ff?.swscale}|${ff?.webp}|${c.arch}`;
        let gate;
        if (cc.v !== P.COMPOSE_CAP || cc.code !== compose.CODE) gate = { on: false, reason: 'code' };
        else if (!ff || !own || !own.version || String(ff.swscale || '') !== String(own.swscale || '') || String(ff.webp || '') !== String(own.webp || '')) gate = { on: false, reason: 'ffmpeg' };
        else {
            const off = this.composeOff.get(id);
            if (off && off.code === cc.code && off.ffmpeg === key) gate = { on: false, reason: 'mismatch' };
            else {
                this.composeOff.delete(id);
                gate = { on: true, other: String(ff.version) !== String(own.version) || c.arch !== process.arch };
            }
        }
        const mb = Number.isFinite(cc.memMb) && cc.memMb > 0 ? Math.min(cc.memMb, 64 * 1024) : 0;
        const h = this.touch(id, { kinds: gate.on ? [...KINDS, 'compose'] : KINDS, compose: gate.on, composeWhy: gate.on ? '' : gate.reason, composeMem: mb * 1024 * 1024 });
        h.composeKey = { code: cc.code, ffmpeg: key };
        if (gate.on) this.composeChecks.setOther(id, gate.other);
        else this.returnFrames(id);
        return gate;
    }

    // Все задания аренды отвечены (кадры без чисел — загрузкой кадра, поздней в том числе): аренда закрывается и не занимает место
    closeIfAnswered(lease) {
        if (lease.closed || ![...lease.jobs.values()].every((j) => j.answered)) return false;
        this.closeLease(lease, { penalty: false, done: true });
        return true;
    }

    // Задания 'frame', которым кадр ещё не загружен, возвращаются в очередь без штрафа: склейка у помощника выключена
    returnFrames(id) {
        const h = this.helpers.get(id);
        if (!h) return;
        let any = false;
        for (const lid of [...h.leases]) {
            const lease = this.leases.get(lid);
            for (const j of lease?.jobs.values() || []) {
                if (j.answered || !j.recipe || j.frame || j.work.state !== 'leased' || j.work.lease !== lease) continue;
                j.answered = true;
                j.work.lease = null;
                j.work.state = 'ready';
                this.ready.unshift(j.work);
                any = true;
            }
            // Помощник такую аренду у себя уже закрыл: пустая у доски она держала бы место и давала 429 на модели до срока
            if (lease) this.closeIfAnswered(lease);
        }
        if (any) this.emit('ready');
    }

    // Кадр и миниатюра от помощника (маршрут frame): проверка файлов, запись на места сервера, ожидатель склейки получает «готово»,
    // кадр иногда идёт на сверку. → { ok: true, late } — late: нужный файл уже лежал (кадр склеил кто-то раньше), ничего не записано
    // или пересобрали игру. Ошибки — WorkError: 410 аренды нет, 404 чужая или нет задания, 409 склейка выключена, 400 файл не годится
    // (what: magic | chunk | dims | size), 507 нет места
    async frameUpload(id, leaseId, n, { frame, thumb }) {
        const lease = this.leases.get(leaseId);
        if (!lease) throw new WorkError(410, 'lease unknown');
        if (lease.helper !== id) throw new WorkError(404, 'lease');
        const h = this.helpers.get(id);
        if (!h) throw new WorkError(410, 'helper unknown');
        this.touch(id);
        if (!h.compose) { this.returnFrames(id); throw new WorkError(409, 'compose-off'); }
        const job = lease.jobs.get(n);
        if (!job || !job.recipe) throw new WorkError(404, 'job');
        const work = job.work;
        const late = () => { if (!job.kinds.length) { job.answered = true; this.closeIfAnswered(lease); } return { ok: true, late: true }; };
        // Кадр уже лежит по тому же рецепту (его загрузила другая аренда): числа этого помощника на таком же кадре годятся
        if (!job.frame && work.state !== 'done' && !work.compose) job.frame = { ok: true, late: true };
        if (job.frame || work.state === 'done' || !work.compose) return late();
        const plan = work.plan;
        const what = (why) => (/^размер/.test(why) ? 'dims' : /больше предела/.test(why) ? 'size' : /RIFF|лишнее|короче/.test(why) ? 'chunk' : 'magic');
        const bad = compose.checkWebp(frame, { w: plan.w, h: plan.h, max: plan.max }) || '';
        if (bad) throw new WorkError(400, 'bad-frame', what(bad));
        const badThumb = compose.checkWebp(thumb, { w: plan.tw, h: plan.th, max: P.MAX_THUMB_BYTES });
        if (badThumb) throw new WorkError(400, 'bad-frame', what(badThumb));
        let r;
        try { r = await this.host.writeFrame(work.game, plan, { frame, thumb }); } catch (e) {
            if (e.code === 'ENOSPC') { this.diskUntil = Date.now() + DISK_PAUSE_MS; throw new WorkError(507, 'disk-full'); }
            throw e;
        }
        // Пока писали, кадр мог получить другой помощник или игру пересобрали: тогда файл уже на месте или работа снята
        if (r === 'stale') { job.frame = { ok: false }; return late(); }
        const src = work.compose;
        job.frame = { ok: true, late: r[work.type === 'thumb' ? 'thumb' : 'frame'] === 'exists' };
        if (src) {
            work.compose = null;
            this.unlock(work);
        }
        // Поздняя загрузка: работа могла уже вернуться в ready с прежним размером — счётчик байт держим по разнице
        if (this.ready.includes(work)) this.readyBytes += thumb.length - (work.prepared?.size || 0);
        work.prepared = { file: plan.thumb, w: plan.w, h: plan.h, size: thumb.length };
        // Ожидатель склейки не ждёт сверки: файл уже годен, а заменит его сверка — так же атомарно
        if (work.pending.has('compose')) this.settle(work, 'compose', { value: true });
        if (r.frame === 'written' || r.thumb === 'written') {
            const key = `@frame\n${path.basename(plan.out, '.webp')}\n${path.basename(plan.thumb, '.webp')}\n${plan.vkey}`;
            this.emit('accepted', { helper: id, rows: [{ game: work.game, key, kinds: MASK.compose, rel: work.rel }] });
            const seq = (h.suspectSeq = (h.suspectSeq || 0) + 1);
            h.suspects.push({ game: work.game, key, seq });
            if (h.suspects.length > SUSPECTS_MAX) h.suspects.shift();
            // Работа, которой нужен был только кадр (composeAhead), закрылась строкой выше — и она тоже идёт на сверку, иначе кадры
            // заранее (обложки, образцы распознавания) не проверялись бы никогда
            if (src && this.composeChecks.pick(id, 'thumb')) work.checking = this.verifyFrame(id, work, job, plan, src, { frame, thumb }, seq);
        }
        if (!job.kinds.length) job.answered = true;
        lease.last = Date.now();
        h.answeredAt = this.clock();
        if (!this.closeIfAnswered(lease) && !lease.closed) { lease.ttl = this.ttl(h, lease); lease.expires = Date.now() + lease.ttl; }
        this.pump();
        return { ok: true, late: job.frame.late };
    }

    // Сверка кадра помощника со своим (фоном, в «Тихо» через ход кадров; не дольше VERIFY_MS). Вердикт — отдать ответы, что ждали
    // (held), проходу, или заменить кадр своим и отдать виды серверу. Нет вердикта (ffmpeg не вышел, срок вышел) — ответы принимаются
    // Промахи считает composeChecks: 3 из 20 выключают склейку этого помощника, модели идут
    verifyFrame(id, work, job, plan, src, theirs, seq) {
        return (async () => {
            let timer;
            let r = null;
            try {
                r = await Promise.race([this.compareFrame(plan, src, theirs), new Promise((resolve) => { timer = setTimeout(() => resolve(null), VERIFY_MS); })]);
            } catch { r = null; } finally { clearTimeout(timer); }
            const h = this.helpers.get(id);
            if (r && h) this.noteCompare(id, h, r.how, seq);
            const ok = !r || !!r.how;
            // Числа, что придут после вердикта «не сошлось», тоже не верим: results отправит их на сервер как 'frame'
            if (!ok) { job.frame.ok = false; work.wrongFrame = true; }
            // Вердикт «не сошлось»: сервер посчитает ответы по виду на своём кадре
            const held = work.held || [];
            work.held = null;
            work.checking = null;
            for (const { kind, value } of held) this.settle(work, kind, ok ? { value } : { server: true });
        })();
    }

    // → { how: 'exact' | 'pixels' | '' (не сошлось) } или null (вердикта нет). Не сошлось — на место встают файлы сервера
    async compareFrame(plan, src, theirs) {
        const host = this.host;
        // Свой рендер и разбор обоих файлов — в один ход кадров: в «Тихо» декодирование (два ffmpeg и цикл по пикселям) не должно идти
        // вторым ядром рядом с ходом. Файлы декодируются по одному
        let own = null;
        try {
            const r = await this.inBackground(() => host.pictureTurn(async () => {
                const mine = await host.renderOwn(plan.game, plan, src);
                if (!mine) return null;
                try {
                    const f = await sameFrame(theirs.frame, mine.frame, { w: plan.w, h: plan.h });
                    const t = await sameFrame(theirs.thumb, mine.thumb, { w: plan.tw, h: plan.th, thumb: true });
                    return { mine, f, t };
                } catch (e) { await host.removeOwn(mine).catch(() => {}); throw e; }
            }));
            if (!r) return null;
            own = r.mine;
            if (r.f && r.t) {
                await host.removeOwn(own);
                return { how: r.f === 'exact' && r.t === 'exact' ? 'exact' : 'pixels' };
            }
            await host.replaceFrame(plan.game, plan, own);
            return { how: '' };
        } catch {
            if (own) await host.removeOwn(own).catch(() => {});
            return null;
        }
    }

    noteCompare(id, h, how, seq = Infinity) {
        const c = h.compare;
        c.n++;
        if (how === 'exact') c.exact++; else if (how === 'pixels') c.pixels++; else c.miss++;
        // Сверка идёт в порядке готовности, а не приёма: удачный вердикт ручается за кадры до сверенного (seq), а принятые после него
        // остаются под подозрением — иначе вердикт, что пришёл позже загрузок, стёр бы их из списка
        if (how) { const later = h.suspects.filter((x) => x.seq > seq); h.suspects.length = 0; h.suspects.push(...later); }
        const s = this.composeChecks.of(id);
        if (c.n === (s.other ? this.composeChecks.other : this.composeChecks.start)) console.log(`[Помощник] склейка: сверено ${c.n}, побайтно ${c.exact}, по пикселям ${c.pixels}, промахов ${c.miss}`);
        if (this.composeChecks.record(id, !!how)) this.disableCompose(id, h);
    }

    // 3 кадра из 20 не сошлись: склейка этого помощника выключена до перезапуска сервера или до смены кода склейки и ffmpeg у него.
    // Модели идут, паузы нет. Кадры с последней удачной сверки удаляются и ответы по ним снимаются одним recall на всё событие
    disableCompose(id, h) {
        this.composeOff.set(id, { reason: 'mismatch', code: h.composeKey?.code, ffmpeg: h.composeKey?.ffmpeg });
        h.compose = false;
        h.composeWhy = 'mismatch';
        h.kinds.delete('compose');
        this.composeChecks.forget(id);
        this.returnFrames(id);
        const rows = h.suspects.splice(0).map((x) => ({ game: x.game, key: x.key, kinds: MASK.compose }));
        console.warn('[Помощник] склейка выключена: 3 кадра из 20 не сошлись с сервером');
        this.emit('compose', { helper: id, on: false, reason: 'mismatch' });
        if (rows.length) Promise.resolve(this.host.recall(rows)).catch((e) => console.warn('[Помощник] снять кадры не вышло:', e.message));
    }

    // --- Контрольные кадры ---

    // Сервер сам считает ответ на кадр, который только что принял от помощника, и сверяет (helperCheck.js). Ответ помощника уже
    // в проходе: сверка идёт фоном и никого не ждёт. Три промаха из 20 — событие 'mismatch' (маршруты ставят помощника на паузу)
    verify(id, work, values) {
        this.reference(work, Object.keys(values)).then((own) => {
            // Нечем посчитать (модели нет, кадр не прочитать) или помощника уже сняли — вердикта нет
            if (!own || !this.helpers.has(id)) return;
            const missed = Object.keys(values).filter((kind) => !(own[kind] !== undefined && sameAnswer(kind, values[kind], own[kind])));
            const ok = !missed.length;
            // Что именно не сошлось: иначе у паузы нет следа, и векторы от тегов отличишь только пересчётом
            if (!ok) console.warn(`[Помощник] контрольный кадр не сошёлся: ${missed.join(', ')} — ${work.game} ${work.rel || ''}`.trim());
            this.emit('checked', { helper: id, game: work.game, ok });
            if (this.checks.record(id, ok)) {
                // Окно начинается заново: после паузы помощник снова проходит стартовые кадры
                this.checks.forget(id);
                this.emit('mismatch', id);
            }
        }).catch(() => {});
    }

    // Ответ сервера на кадр: { вид: значение } или null. Только свой расчёт, из файлов ответов ничего не берётся
    async reference(work, kinds) {
        const host = this.host;
        const out = {};
        if (work.type === 'thumb') {
            const file = work.prepared?.file;
            if (!file || !(await fsp.stat(file).catch(() => null))) return null;
            for (const kind of kinds) {
                const value = await this.inBackground(() => host.pictureTurn(async () => {
                    if (kind === 'tags') return (await host.tags.tag(file).catch(() => null)) || null;
                    const seen = {};
                    const score = await host.vision.score(file, seen).catch(() => null);
                    return score === null || !seen.embed ? null : this.packEmbed(seen.embed);
                })).catch(() => null);
                if (!value) return null;
                out[kind] = value;
            }
            return out;
        }
        const img = await host.image(work.game, work.rel).catch(() => null);
        const dims = img && this.pngSize(img.data);
        if (!dims || !dims.w || !dims.h || Math.min(dims.w, dims.h) < faces.FACE_IMAGE_MIN) return null;
        // Кадр целиком — во временный файл: ffmpeg читает с диска (так же в facePass)
        const tmp = path.join(os.tmpdir(), `mimikin-face-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
        try {
            await fsp.writeFile(tmp, img.data);
            const r = await this.inBackground(() => faces.frameRows(tmp, dims.w, dims.h, { turn: (fn) => host.pictureTurn(fn), stale: () => work.cancelled, detector: host.faces, tags: host.tags }));
            if (r.fail) return null;
            out.faces = faces.finishRows(r.rows, dims.w, dims.h, host.tags);
            return out;
        } catch { return null; } finally { await fsp.rm(tmp, { force: true }); }
    }

    // --- Время: истёкшие аренды, пропавший помощник, застрявшие работы ---

    wake() {
        if (this.timer) return;
        this.timer = setInterval(() => this.sweep(), SWEEP_MS);
        this.timer.unref?.();
    }

    sweep() {
        const now = Date.now();
        for (const lease of [...this.leases.values()]) {
            if (lease.closed) { if (now > lease.until) this.leases.delete(lease.id); continue; }
            // Истекла: кадры возвращаются в очередь, а запоздалый ответ ещё примется, если кадр никто не сделал (results)
            if (now > lease.expires) this.closeLease(lease, { penalty: true });
        }
        this.rescue();
        // Склейки у помощников больше нет (выключена воротами или промахами, диск полон): кадры с рецептом готовит сервер, а те, что
        // ждали только склейку, получают «сам»
        for (const work of [...this.ready]) {
            if (!work.compose || this.composer(work.pending, work.compose.cost)) continue;
            this.unqueue(work);
            this.unlock(work);
            work.compose = null;
            work.prepared = null;
            work.noPlan = true;
            if ([...work.pending].every((k) => k === 'compose')) { this.settle(work, 'compose', { server: true }); continue; }
            work.state = 'waiting';
            this.queue.unshift(work);
        }
        // Помощников на связи нет: всё, что ждёт, считает сервер сам, как раньше. Аренды дотекут сами
        if (!this.helping()) {
            for (const work of [...this.queue, ...this.ready]) for (const kind of [...work.pending]) this.settle(work, kind, { server: true });
            this.applyLanes();
        }
        if (!this.byFrame.size && !this.leases.size && this.timer) { clearInterval(this.timer); this.timer = null; }
        this.pump();
    }

    // Страховка от вечного ожидания, какой бы ни была причина: проход ждёт ответа доски, и потерянная работа держала бы его до перезапуска,
    // а в журнале об этом ничего не было бы. Движение видно снаружи — состояние, место в очереди,
    // аренда, ответы в ней, — поэтому пути, которые работу двигают, о страховке не знают. Стоит дольше срока — ответ «считай сам», а аренды
    // без движения доска забывает: помощник получит 410 и возьмёт новую
    rescue() {
        const now = this.clock();
        const stuck = [];
        const movesOf = (lease) => { let n = 0; for (const j of lease?.jobs.values() || []) n += (j.answered ? 1 : 0) + (j.frame ? 1 : 0); return n; };
        for (const line of [this.queue, this.ready]) line.forEach((w, i) => { w.at = i; });
        for (const set of this.byFrame.values()) {
            for (const w of set) {
                const inLine = w.state === 'ready' || (w.state === 'waiting' && !w.after);
                const sign = [w.state, w.after, w.lease?.id, movesOf(w.lease), inLine ? w.at : ''].join(' ');
                // Кадр склеивает другая работа доски — у неё свой срок, по нему освободится и эта
                const holder = w.after && this.composing.get(w.after);
                if (w.sign !== sign || (holder && holder !== w && holder.state !== 'done')) { w.sign = sign; w.since = now; }
                const idle = now - w.since;
                const limit = inLine ? 2 * this.stallMs : w.lease ? Math.max(this.stallMs, Math.min(TTL_MAX, 2 * w.lease.ttl)) : this.stallMs;
                if (idle > limit || (w.state === 'ready' && w.tries >= LEASES_MAX)) stuck.push({ w, idle });
            }
        }
        if (!stuck.length) return;
        // Одной строкой на весь случай: одинаковые работы — числом, пример — первая из них
        const groups = new Map();
        const leases = new Set();
        for (const { w, idle } of stuck) {
            const open = !!w.lease && this.leases.get(w.lease.id) === w.lease;
            if (open) leases.add(w.lease);
            const waits = w.after ? 'чужой склейки этого кадра' : w.checking ? 'сверки кадра' : w.state === 'ready' && w.tries >= LEASES_MAX ? `${LEASES_MAX} аренд без ответа` : WAITS_FOR[w.state];
            const key = `${[...w.pending].join('+')}, ${w.state}, ждали ${waits}${w.state === 'leased' && !open && !w.checking ? ' (аренды на доске нет)' : ''}`;
            const g = groups.get(key) || groups.set(key, { n: 0, idle: 0, w }).get(key);
            g.n++;
            g.idle = Math.max(g.idle, idle);
        }
        // Ни одного ответа за весь срок ни в этой аренде, ни в других — помощник только продлевает: дальше полчаса без него
        const mute = new Set();
        for (const lease of leases) {
            const h = this.helpers.get(lease.helper);
            if (h && !movesOf(lease) && now - (h.answeredAt ?? -Infinity) > this.stallMs) mute.add(h);
        }
        const key = [...groups.keys()].join('; ');
        if (key !== this.told.key || now - this.told.at > this.stallMs) {
            this.told = { key, at: now };
            console.warn(`[Помощник] разбор стоял, кадры считает сервер: ${[...groups].map(([k, g]) => `${g.n} × ${k}, ${Math.round(g.idle / 60000)} мин, например ${g.w.game} ${g.w.rel}`).join('; ')}${mute.size ? `. Помощник не ответил ни разу — ${Math.round(BENCH_MS / 60000)} мин без него` : ''}`);
        }
        for (const { w } of stuck) {
            this.freeSlot(w);
            for (const kind of [...w.pending]) this.settle(w, kind, { server: true });
        }
        for (const lease of leases) {
            this.closeLease(lease, { penalty: true });
            this.leases.delete(lease.id);
        }
        for (const h of mute) h.benched = now + BENCH_MS;
    }
}

module.exports = { PictureWork, WorkError, MASK };
