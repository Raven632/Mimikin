// «Из игры» в карточке: шесть CG из галереи самой игры — персонажи и сцены, а не фоны, интерфейс и заставки.
// Что берём: альбомы раздела «CG» (фоны, слои, значки и ролики — другие разделы оглавления, services/gallery.js). Если игру
// прошёл разметчик (feedAlbums) — только кадры с людьми и без тегов про детей, а кадры с «1girl», «2girls» и им подобными
// идут чаще. Игра не размечена — все её CG, но не на равных: сцены, у которых есть событие игры (ev), идут втрое чаще
// (это рисунки, ради которых играют), россыпь без альбома и кадры заметно мельче самых больших в игре — реже; у кого
// сторона мельче MIN_SIDE, тот значок. Россыпь — один кандидат на всю кучу, а не по кандидату на кадр: у большой игры в ней
// сотни картинок (фоны, вставки), и числом она забивала шестёрку, хотя каждый её кадр и шёл реже (на dev — пустой класс).
// Чёрные и одноцветные кадры (затемнение, вспышка, пустой фон под текст) не берём: яркость и разброс каждого кадра меряем
// один раз по его миниатюре (ffmpeg, 9×8 точек) и держим в _media/<игра>/card-cg.json. Меряем фоном после ответа, никогда
// не во время запроса: сегодняшние и завтрашние кандидаты. Поэтому сначала идут уже проверенные кадры, непроверенные —
// только если проверенных не хватает (первое открытие игры). Там же отпечаток (dHash): почти одинаковые кадры — варианты
// одной картинки — в шестёрку вместе не попадают.
// Разнообразие: по одному кадру из разного альбома. Выбор стабилен в пределах дня и игры (зерно — id и дата), а завтра —
// другой: человек видит «иногда новое», но кадры не прыгают при каждом открытии окна.
// «Без спойлеров» (nospoil): только сцены, которые человек уже встретил («Путь», sceneUnlock.foundOf); остальное окно не
// показывает вовсе. Закрываем только игру, которую начали в Mimikin (в «Пути» есть записи): у остальных «найдено» пусто не
// потому, что человек ничего не видел, а потому, что играл не здесь, — стена из пустоты там не защита, а поломка. Скрытые теги человека (hide) тоже учитываются: кадр с ними не берём.
// У каждого кадра — ключ его альбома (album): окно игры открывает галерею сразу на этом кадре.
const crypto = require('crypto');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const gallery = require('./gallery.js');
const { eventOfAlbum, foundOf } = require('./sceneUnlock.js');
const { distance } = require('../utils/imagehash.js');
const { startedOf } = require('../utils/runs.js');

const PICKS = 6;
const MIN_SIDE = 240;
// Кадр с людьми: один, двое, несколько. «no_humans» разметчик уже отсёк в feedAlbums
const PEOPLE_TAG = /^(?:\d\+?(?:girl|boy)s?|multiple_(?:girls|boys)|solo|couple|group)$/;
// Средняя яркость (0…255) ниже — кадр чёрный; разброс яркости ниже — одноцветный. Подобрано на играх dev (264 кадра):
// заливки и слои эффектов дают разброс до 4, настоящие кадры — от 16; самые тёмные настоящие (врезка на прозрачном,
// ночная сцена) — яркость от 18 при разбросе от 34
const DARK = 12;
const FLAT = 8;
// Отпечатки ближе этого (бит из 64) — одна картинка с другим выражением лица или деталью одежды
const NEAR = 8;
// Сколько кадров альбома пробуем, прежде чем перейти к следующему, и сколько кадров меряем за один раз
const TRY = 3;
const MEASURE_MAX = 24;
const PROBE_TIMEOUT_MS = 10 * 1000;
const STATS_GAMES = 300;

// Зерно на день и игру → детерминированный генератор (mulberry32)
function rngFor(id, day) {
    const h = crypto.createHash('sha1').update(`${id}|${day}`).digest();
    let a = h.readUInt32LE(0);
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// --- Замеры кадров: { файл: [яркость, разброс, отпечаток] | 0 — измерить не вышло } ---
const statsPath = (id) => path.join(gallery.mediaDir, id, 'card-cg.json');
const statsMemo = new Map();
async function statsOf(id) {
    const hit = statsMemo.get(id);
    if (hit) return hit;
    let items = {};
    if (gallery.mediaDir) {
        try {
            const raw = JSON.parse(await fsp.readFile(statsPath(id), 'utf8'));
            if (raw?.v === 1 && raw.items && typeof raw.items === 'object') items = raw.items;
        } catch { /* файла ещё нет или он недописан — померим заново */ }
    }
    if (statsMemo.size >= STATS_GAMES) statsMemo.delete(statsMemo.keys().next().value);
    statsMemo.set(id, items);
    return items;
}

// Яркость, разброс и отпечаток картинки: ffmpeg ужимает её до 9×8 серых точек. Прозрачное — на чёрный, как в отпечатках
// галереи (utils/imagehash.js). null — не прочиталась
function probe(file) {
    return new Promise((resolve) => {
        const proc = spawn('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1',
            '-vf', 'format=rgba,premultiply=inplace=1,scale=9:8:flags=area,format=gray', '-f', 'rawvideo', 'pipe:1']);
        try { os.setPriority(proc.pid, 10); } catch { /* нет прав или процесс уже вышел — не важно */ }
        const out = [];
        const timer = setTimeout(() => proc.kill('SIGKILL'), PROBE_TIMEOUT_MS);
        proc.stdout.on('data', (d) => out.push(d));
        proc.on('error', () => { clearTimeout(timer); resolve(null); });
        proc.on('close', (code) => {
            clearTimeout(timer);
            const px = Buffer.concat(out);
            if (code !== 0 || px.length < 72) return resolve(null);
            let sum = 0;
            for (let i = 0; i < 72; i++) sum += px[i];
            const luma = sum / 72;
            let dev = 0;
            for (let i = 0; i < 72; i++) dev += (px[i] - luma) ** 2;
            let bits = 0n;
            for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = (bits << 1n) | (px[y * 9 + x] > px[y * 9 + x + 1] ? 1n : 0n);
            resolve([Math.round(luma), Math.round(Math.sqrt(dev / 72)), bits.toString(16).padStart(16, '0')]);
        });
    });
}

// Очередь замеров — одна на сервер и по одному кадру: предпросмотр на обложках спрашивает подбор у многих игр подряд
const queue = [];
const queued = new Set();
let working = null;
function measure(id, files, all) {
    if (!gallery.mediaDir || !files.length || queued.has(id)) return;
    queued.add(id);
    queue.push({ id, files, all });
    if (!working) working = work().finally(() => { working = null; });
}
async function work() {
    while (queue.length) {
        const { id, files, all } = queue.shift();
        try {
            const items = await statsOf(id);
            let fresh = 0;
            for (const file of files) {
                if (file in items) continue;
                // Миниатюра та же, что покажет окно: кадр уже расшифрован и склеен, а читать 360 точек дешевле, чем оригинал
                const thumb = await gallery.inBackground(() => gallery.thumb(id, file)).catch(() => null);
                items[file] = (thumb && await module.exports.probe(thumb).catch(() => null)) || 0;
                fresh++;
            }
            if (fresh) {
                // Галерею пересобрали — замеры кадров, которых в ней больше нет, не копим
                for (const f of Object.keys(items)) if (!all.has(f)) delete items[f];
                const tmp = `${statsPath(id)}.${process.pid}.tmp`;
                await fsp.writeFile(tmp, JSON.stringify({ v: 1, items }));
                await fsp.rename(tmp, statsPath(id));
            }
        } catch { /* папки игры в _media нет или диск полон — померим в другой раз */ }
        queued.delete(id);
    }
}
// Для тестов: дождаться, пока очередь замеров опустеет
const idle = async () => { while (working) await working; };

// Кандидаты: [{ key, album, ev, w, h, weight, frames: [file] }]. null — галереи у игры нет
async function candidates(id, hide) {
    const index = await gallery.cached(id).catch(() => null);
    if (!index || !Array.isArray(index.albums)) return null;
    const tagged = await gallery.feedAlbums(id).catch(() => null);
    const out = [];
    if (tagged) {
        const names = (await gallery.tags.list().catch(() => null)) || [];
        const hidden = new Set(hide.map((n) => names.indexOf(n)).filter((t) => t >= 0));
        for (const a of tagged) {
            const frames = a.frames.filter((f) => !f.t.some((t) => hidden.has(t)));
            if (!frames.length) continue;
            const people = frames.some((f) => f.t.some((t) => PEOPLE_TAG.test(names[t] || '')));
            const ev = eventOfAlbum(a);
            out.push({ key: a.frames.length === 1 ? `${a.key}\n${a.frames[0].file}` : a.key, album: a.key, ev, w: a.w, h: a.h, weight: (people ? 2 : 1) + (ev ? 1 : 0), frames: frames.map((f) => f.file) });
        }
        // Россыпь разметчик отдаёт кадрами порознь под одним ключом альбома — собираем обратно в одного кандидата, реже обычного
        const seen = new Map();
        for (const c of out.splice(0)) {
            const pile = seen.get(c.album);
            if (!pile) { seen.set(c.album, c); out.push(c); continue; }
            if (!pile.pile) Object.assign(pile, { key: c.album, ev: '', weight: pile.weight * 0.6, pile: true });
            pile.frames.push(...c.frames);
            pile.weight = Math.max(pile.weight, c.weight * 0.6);
        }
    } else {
        for (const a of index.albums) {
            if (a.kind !== 'cg' || a.panel || a.anim || !a.files?.length) continue;
            if (a.w && a.h && Math.min(a.w, a.h) < MIN_SIDE) continue;
            if (a.loose) out.push({ key: a.key, album: a.key, ev: '', w: a.w, h: a.h, weight: 0.6, frames: [...new Set(a.files)] });
            else { const ev = eventOfAlbum(a); out.push({ key: a.key, album: a.key, ev, w: a.w, h: a.h, weight: ev ? 3 : 1, frames: [...new Set([a.cover, ...a.files].filter(Boolean))] }); }
        }
        // Мелкие рядом с большими — обычно вставки, портреты и куски интерфейса, которые игра держит среди картинок
        const big = Math.max(0, ...out.map((c) => (c.w || 0) * (c.h || 0)));
        for (const c of out) {
            const share = big && c.w && c.h ? (c.w * c.h) / big : 1;
            if (share < 0.25) c.weight *= 0.2; else if (share < 0.6) c.weight *= 0.5;
        }
    }
    // Разметчик не оставил от игры ничего, хотя CG в ней есть: кадры с тегами про детей (или сплошь без людей) — feedAlbums.
    // Предпросмотру на обложке этого мало знать как «кадров нет»: кадры магазина такой игры он тоже не листает
    const barred = !!tagged && !tagged.length && index.albums.some((a) => a.kind === 'cg' && !a.panel && !a.anim && a.files?.length);
    // Число — то же, что у раздела «Картинки» в галерее (альбомы без служебных и диалогов): «Вся галерея N» не расходится с ней
    const total = index.albums.filter((a) => a.kind !== 'engine' && a.kind !== 'dialogue').length;
    return { list: out, total, barred, tagged: !!tagged };
}

// Шестёрка на день: { frames, ask } — ask: кадры без замера, которые стоит померить к следующему разу
function plan(id, list, day, items) {
    const rand = rngFor(id, day);
    // Случайный порядок с весом (Efraimidis–Spirakis): ключ u^(1/w), больший — раньше
    const order = list.map((c) => ({ c, k: rand() ** (1 / c.weight) })).sort((a, b) => b.k - a.k || (a.c.key < b.c.key ? -1 : 1)).map((x) => x.c);
    const bad = (f) => { const s = items[f]; return Array.isArray(s) && (s[0] < DARK || s[1] < FLAT); };
    const sure = (f) => Array.isArray(items[f]) && !bad(f);
    // Какие кадры альбома пробуем сегодня: порядок от замеров не зависит, иначе выбор менялся бы, пока идут замеры
    const tries = new Map();
    const triesOf = (c) => {
        if (!tries.has(c)) {
            const r = rngFor(`${id}|${c.key}`, day);
            tries.set(c, c.frames.map((f) => ({ f, k: r() })).sort((a, b) => a.k - b.k || (a.f < b.f ? -1 : 1)).slice(0, TRY).map((x) => x.f));
        }
        return tries.get(c);
    };
    const frames = [];
    const taken = new Set();
    const used = new Set();
    const near = (f) => { const h = items[f]?.[2]; return !!h && frames.some((x) => { const g = items[x.file]?.[2]; return !!g && distance(h, g) <= NEAR; }); };
    const take = (c, file) => { taken.add(file); used.add(c); frames.push({ file, w: c.w, h: c.h, album: c.album }); };
    // Сначала проверенные кадры, потом те, что ещё не меряли: чёрный кадр может показаться только при первом открытии игры
    for (const want of [sure, (f) => !bad(f)]) {
        for (const c of order) {
            if (frames.length >= PICKS) break;
            if (used.has(c) || (want === sure && !c.frames.some(sure))) continue;
            const file = triesOf(c).find((f) => !taken.has(f) && want(f) && !near(f));
            if (file) take(c, file);
        }
    }
    // Альбомов меньше шести — добираем другими кадрами тех же альбомов, а не повторами и не вариантами уже взятого. Раундов —
    // пока добавляется: у игры, где кроме россыпи ничего нет, кандидат один
    for (let round = 0, more = true; frames.length < PICKS && more && round < PICKS; round++) {
        more = false;
        for (const c of order) {
            if (frames.length >= PICKS) break;
            const spare = c.frames.filter((f) => !taken.has(f) && !bad(f) && !near(f));
            if (spare.length) { take(c, spare[Math.floor(rand() * spare.length)]); more = true; }
        }
    }
    // Что померить: взятое без замера, запас из следующих по порядку альбомов; у маленькой игры — всё, из чего добирали
    const ask = new Set(frames.map((x) => x.file));
    for (const c of order.slice(0, PICKS * 2)) for (const f of (order.length < PICKS ? c.frames : triesOf(c))) ask.add(f);
    return { frames, ask: [...ask].filter((f) => !(f in items)).slice(0, MEASURE_MAX) };
}

// → { frames: [{ file, w, h, album }], total, held } — total: число картинок раздела «Картинки» («Вся галерея N»); held — «без спойлеров»
// убрал всё: есть что показать, но человек этих сцен ещё не нашёл (игра начата, а сцен в «Пути» нет). Галереи нет — total 0. barred — игру целиком отсёк разметчик.
// tagged: false — галерея есть, но разметчик её ещё не прошёл: в подбор идут все CG, и фоны (море, занавес) тоже проходят.
// «Из игры» в окне их показывает, а предпросмотр на обложке берёт кадры магазина (coverPreview.js)
async function picks(id, { nospoil = false, force = false, entries = [], hide = [], day = new Date().toISOString().slice(0, 10) } = {}) {
    const got = await candidates(id, hide);
    const raw = got && !got.tagged ? { tagged: false } : {};
    if (!got || !got.list.length) return { frames: [], total: 0, held: false, ...raw, ...(got?.barred ? { barred: true } : {}) };
    let list = got.list;
    // Игру не начинали (в «Пути» пусто) — режим ничего не закрывает, если его не включили для этой игры руками (force)
    const lock = nospoil && (startedOf(entries) || force);
    if (lock) {
        const found = foundOf(entries);
        list = list.filter((c) => c.ev && found.has(c.ev));
    }
    const items = await statsOf(id);
    const today = plan(id, list, day, items);
    // Завтрашнюю шестёрку меряем сегодня: кто открывает игру каждый день, непроверенных кадров не видит вовсе
    const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000);
    const tomorrow = Number.isNaN(next.getTime()) ? { ask: [] } : plan(id, list, next.toISOString().slice(0, 10), items);
    const ask = [...new Set([...today.ask, ...tomorrow.ask])];
    if (ask.length) measure(id, ask, new Set(got.list.flatMap((c) => c.frames)));
    return { frames: today.frames, total: got.total, held: lock && !today.frames.length, ...raw };
}

module.exports = { picks, probe, idle, PICKS };
