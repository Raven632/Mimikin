const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const gallery = require('./gallery.js');
const { markScene } = require('./hidden.js');

// «Кто есть кто»: лента сцен человека без мусора. Замер по 30 играм: каждая пятая плитка (18 %) — повтор обложки того же человека (гости
// одного альбома берут один первый кадр: у Rena Kudo шесть одинаковых). Правила:
//  1. разные сцены: первый проход — по одной сцене из каждого альбома по порядку галереи, второй дозаполняет; порядок плиток — галереи;
//  2. без повторов: обложка уже была у прежней плитки (тот же файл или тот же «@cg/хеш») — берём следующий кадр этой сцены; все кадры
//     повторы — плитку пропускаем (счёт «N сцен» не меняется, лента короче);
//  3. без чёрных кадров: яркость миниатюры (gallery.tonesOf, как у отсева мусора среди CG) — средняя < 16 и разброс < 8; нет замера —
//     берём как есть (ответ не ждёт), замеры идут фоном и сказываются при следующем открытии. «@cg/…» и ролики не меряем.
// Кадр меняется только при повторе или тёмном кадре: плитка всё равно открывает ту же сцену
const STRIP_MAX = 8;
const DARK_MEAN = 16;
const DARK_SPREAD = 8;
const asArray = (v) => (Array.isArray(v) ? v : []);
const VIDEO = /\.(webm|mp4|m4v|ogv)(?:#.*)?$/i;
const CG = '@cg/';

// Кадры сцены: сначала обложка плитки (как у галереи, galleryView.sceneRows), потом остальные кадры сцены (гость альбома — его кадры)
function framesOf(a, n) {
    if (!a || a.spine || a.live2d) return [];
    const files = asArray(a.files);
    const own = asArray(a.scenes).length ? asArray(a.scenes[n]?.f).map((i) => files[i]) : files;
    const cover = (asArray(a.scenes).length ? files[a.scenes[n]?.f?.[0]] : '') || a.cover || files[0] || '';
    return [...new Set([cover, ...own].filter(Boolean))];
}

const dark = (m) => !!m && m[0] < DARK_MEAN && m[1] < DARK_SPREAD;
const measurable = (f) => !!f && !f.startsWith(CG) && !VIDEO.test(f);

// rows — сцены человека по порядку галереи ({ row, a, n }); tones — Map(файл → [средняя, разброс]); max — плиток; drop — пропускать
// сцены, у которых все кадры повторы или тёмные (лента), а не оставлять повтор (страница человека: там нужны все сцены)
// → { tiles: [{ r, c }] — в порядке галереи, want: [файлы без замера, которые стоит измерить] }
function strip(rows, tones, { max = STRIP_MAX, drop = true } = {}) {
    const order = new Map(rows.map((r, i) => [r, i]));
    const seen = new Set();
    const first = [];
    const rest = [];
    for (const r of rows) {
        const k = r.a?.key ?? r.row;
        if (seen.has(k)) rest.push(r); else { seen.add(k); first.push(r); }
    }
    const used = new Set();
    const want = new Set();
    const tiles = [];
    for (const r of [...first, ...rest]) {
        if (tiles.length >= max) break;
        const frames = framesOf(r.a, r.n);
        // Нет кадров (набор Spine или Live2D, кадр снимает браузер) — плитка как есть
        if (!frames.length) { tiles.push({ r, c: '' }); continue; }
        const free = frames.filter((f) => !used.has(f));
        let c = free.find((f) => !measurable(f) || !dark(tones.get(f)));
        if (c === undefined) {
            if (drop) continue;
            c = frames[0];
        }
        for (const f of frames.slice(0, 1 + frames.indexOf(c))) if (measurable(f) && !tones.has(f)) want.add(f);
        used.add(c);
        tiles.push({ r, c });
    }
    tiles.sort((x, y) => order.get(x.r) - order.get(y.r));
    return { tiles, want: [...want] };
}

// --- Замеры ---
// Готовые — gallery-opaque.json (индексы 8 и 9: [средняя, разброс] — у плоских рисунков), свои — _media/<игра>/people-strip.json
// с ключом «оглавление|проход»: новая версия игры или оглавления — новые замеры
const dir = (id) => path.join(gallery.mediaDir, id);
const ownFile = (id) => path.join(dir(id), 'people-strip.json');
const memo = new Map();
const jobs = new Map();
const keyOf = (index, w) => `${index?.builtAt || 0}|${w?.src || ''}`;

async function tonesOf(id, key) {
    const tones = new Map();
    try {
        const opaque = JSON.parse(await fsp.readFile(path.join(path.dirname(gallery.indexPath(id)), 'gallery-opaque.json'), 'utf8')) || {};
        for (const [rel, k] of Object.entries(opaque)) if (Array.isArray(k) && k.length >= 10) tones.set(rel, [k[8], k[9]]);
    } catch { /* замеров галереи нет */ }
    let own = memo.get(id);
    if (!own) {
        try { own = JSON.parse(await fsp.readFile(ownFile(id), 'utf8')); } catch { own = null; }
        if (own) memo.set(id, own);
    }
    if (own && own.key === key) for (const [rel, m] of Object.entries(own.tones || {})) tones.set(rel, m);
    return tones;
}

// Измерить файлы фоном (одна обрезка за раз в очереди картинок галереи). Кадр, что не прочитался, помечаем [255, 255] — не тёмный, и
// заново его не просим
function measure(id, root, key, files, { turn = null, tonesOfFile = null } = {}) {
    if (jobs.has(id) || !files.length) return jobs.get(id) || Promise.resolve();
    const job = (async () => {
        const prev = memo.get(id);
        const tones = { ...(prev && prev.key === key ? prev.tones : {}) };
        const run = turn || ((fn) => gallery.pictureTurn(fn));
        const one = tonesOfFile || ((f) => gallery.tonesOf(path.join(root, f.replace(/#\.(webm|mp4)$/i, '')), root));
        for (const f of files) {
            if (f in tones) continue;
            await run(async () => { tones[f] = (await one(f).catch(() => null)) || [255, 255]; return true; });
        }
        const saved = { key, tones };
        memo.set(id, saved);
        const tmp = `${ownFile(id)}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        await fsp.mkdir(dir(id), { recursive: true });
        await fsp.writeFile(tmp, JSON.stringify(saved)).then(() => fsp.rename(tmp, ownFile(id))).catch((e) => fsp.rm(tmp, { force: true }).then(() => { throw e; }));
    })().catch((e) => console.warn(`[Кто есть кто] ${id}: замер кадров ленты не вышел: ${e.message}`)).finally(() => jobs.delete(id));
    jobs.set(id, job);
    return job;
}

// «Её страница» с учётом скрытых тегов человека (services/hidden.js): gone — Map(ключ сцены → тег); mine — { mode: 'hide' | 'blur', match }.
// «Убирать» — сцена и все её кадры (rows, cg, главный кадр, сцена «Впервые»); «размывать» — v у сцены и у каждого её кадра. Иначе то, что человек просил
// не показывать, всплыло бы в сетке CG (до 1000 кадров)
function hideScenes(view, mine, gone) {
    if (!gone || !gone.size) return view;
    if (mine.mode === 'hide') {
        const { main, ...rest } = view;
        // Реплика и событие «Впервые» из скрытой сцены — тоже её часть: остаются только место и «вы были здесь»
        const first = view.first && markScene(view.first, mine, gone);
        const { line: _l, event: _e, ...bare } = first || {};
        return { ...rest, rows: view.rows.filter((r) => !gone.has(r.k)), cg: view.cg.filter((c) => !gone.has(c.k)), ...(main && !gone.has(main.k) ? { main } : {}), ...(first ? { first: first === view.first ? first : bare } : {}) };
    }
    const veil = (k) => (gone.has(k) ? { v: mine.match.picture(gone.get(k)) } : {});
    return { ...view, rows: view.rows.map((r) => ({ ...r, ...veil(r.k) })), cg: view.cg.map((c) => ({ ...c, ...veil(c.k) })), ...(view.main ? { main: { ...view.main, ...veil(view.main.k) } } : {}), ...(view.first ? { first: markScene(view.first, mine, gone) } : {}) };
}

const forget = (id) => { memo.delete(id); };
const drop = (id) => { forget(id); return fsp.rm(ownFile(id), { force: true }); };

module.exports = { hideScenes, strip, framesOf, tonesOf, measure, keyOf, forget, drop, STRIP_MAX, dark };
