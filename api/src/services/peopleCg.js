const { eventOfAlbum } = require('./sceneUnlock.js');
const fsp = require('fs').promises;
const faces = require('./galleryFaces.js');
const sceneOrder = require('./sceneOrder.js');
const { analysisOn } = require('./galleryModels.js');

// «Кто есть кто»: лицо человека из CG сцен, где он есть. Ничего не режет и не решает про файлы: берёт лица, что нашёл разбор
// (gallery.facePass, gallery-faces.json), и отвечает, чьё какое. Правила:
//  - голова тесная, обрезку проверил разметчик (ворота gate): спокойная по его оценке, рот ничем не закрыт, не детская;
//  - лица группируются по цвету волос и глаз и полу; группа — один «человек»;
//  - группа достаётся человеку, если он есть хотя бы в половине её сцен, минимум в двух, и группа не «везде» (больше половины
//    всех сцен с лицами — это главный персонаж, что есть в каждой; его лицо не раздаём никому, кроме неё самой — главной, LEAD_*), и нет
//    «ничьей» — другого человека из тех же сцен с не меньшим числом общих;
//  - один человек — одна группа, одна группа — один человек, сильнейшие первыми.
// Без правила «ничьей» и «минимум двух сцен» стражнику-мужчине доставалось женское лицо.
const HAIR = 'blonde brown black blue pink purple red white grey green orange silver aqua light_brown light_blue light_purple dark_blue multicolored'.split(' ');
const EYES = 'blue brown green grey orange pink purple red yellow aqua black white heterochromia'.split(' ');
// Что на обрезке головы делает её непоказываемой: рот закрыт или показан крупно
const MOUTH = ['mouth_hold', 'object_in_mouth', 'uvula', 'saliva', 'tongue'];
// Лицо не в покое (слёзы, пот, румянец, полуприкрытые глаза): такой вид годится, но спокойный лучше
const UNCALM = 'tongue_out saliva drooling tears crying heavy_breathing sweat trembling half-closed_eyes wavy_mouth blush nose_blush'.split(' ');
// Группы цветов: разметчик путает оттенки одного цвета, а группа не должна от этого распадаться
const HG = { white: 'w', grey: 'w', silver: 'w', light_brown: 'br', brown: 'br', purple: 'pu', light_purple: 'pu', blue: 'bl', light_blue: 'bl', aqua: 'bl', dark_blue: 'bk', black: 'bk' };
const EG = { grey: 'w', white: 'w', aqua: 'bl', blue: 'bl', black: 'bk' };
// Сколько видов лица (ранних сцен) оставляем человеку для «Без спойлеров»
const ALTS = 3;
const SURE = 0.35;

// Отметка лиц из сцен для ключа решения: время записи gallery-faces.json; «Разбор картинок» выключен — '' (лица не показываем,
// даже если файл остался от прошлого включения)
async function stamp(gal, id) {
    if (!analysisOn()) return '';
    // Файл лиц дописывается каждые несколько кадров: время — по 10 минут, иначе решение пересобиралось бы при каждом открытии вкладки;
    // детектор недоступен — это другое решение (лиц нет), и оно не должно прилипнуть, когда он вернётся
    return fsp.stat(gal.facesPath(id)).then((st) => `${Math.floor(st.mtimeMs / 600000)}${gal.faces.available ? '' : 'x'}`, () => '');
}

// Сцены человека для лиц: Map(человек → Set(ключей альбомов), до последнего перевода строки — в ключе альбома события он тоже
// бывает). Спрятанному из ряда главному (scenes.lead) — по полному составу (of): у героини, что есть в каждой сцене, в ряду их 0;
// остальным — как в ряду (chipOf), иначе героиня «везде» давала бы ничью каждой группе. Догадки состава (guess: имя в названии,
// похожие кадры, «есть почти везде») лицам не идут, кроме said: в 14–19 % они неверны, и ошибка стала бы чужим лицом
function albumsOf(scenes) {
    const lead = scenes.lead instanceof Set ? scenes.lead : new Set();
    const keys = (rows) => new Set((rows || []).filter((r) => !r.guess || r.guess === 'said').map((r) => r.row.slice(0, r.row.lastIndexOf('\n'))));
    const of = new Map();
    for (const [pid, rows] of scenes.chipOf || scenes.of) if (!lead.has(pid)) of.set(pid, keys(rows));
    for (const pid of lead) if (scenes.of.has(pid)) of.set(pid, keys(scenes.of.get(pid)));
    return { of, lead };
}

// Данные разбора для решения: лица кадров, сцены людей, события альбомов. null — разбора нет (выключен, не дошёл до игры)
// gal — GalleryService, scenes — scenesOf людей (people.js: of, chipOf, lead), cast — «Кто в сцене»
async function load(gal, id, index, cast, scenes) {
    if (!index || !analysisOn() || !gal.faces.available) return null;
    const names = await gal.tags.list();
    if (!names) return null;
    const model = `${gal.faces.version}.${gal.tags.version}`;
    const { items } = await gal.passLoad(gal.facesPath(id), model);
    if (!Object.keys(items).length) return null;
    const byRel = new Map();
    for (const [key, value] of Object.entries(items)) if (Array.isArray(value)) byRel.set(key.split('\n')[0], value);
    const albumEv = new Map();
    for (const a of index.albums) if (a.script && a.kind !== 'dialogue') albumEv.set(a.key, eventOfAlbum(a));
    const frames = [];
    for (const f of gal.faceFrames(index, cast)) {
        const list = byRel.get(f.rel);
        if (!list || !list.length) continue;
        frames.push({ rel: f.rel, albums: f.albums, faces: list });
    }
    // Какой альбом раньше — по первой его сцене во вкладке «Сцены» (мест нет — как стоят в оглавлении)
    const places = sceneOrder.placesOf(index.albums);
    const keys = places ? [...places].sort((a, b) => a[1] - b[1]).map(([row]) => row.slice(0, row.lastIndexOf('\n'))) : albumEv.keys();
    const order = new Map([...new Set(keys)].map((k, i) => [k, i]));
    const { of, lead } = albumsOf(scenes);
    // Ключ сцены кадра «альбом\nномер» — как у плиток и скрытых тегов (libraryScenes): у альбома со сценами — та, где этот кадр
    const byKey = new Map(index.albums.map((a) => [a.key, a]));
    const rowOf = (rel, key) => {
        const a = byKey.get(key);
        const i = Array.isArray(a?.files) ? a.files.indexOf(rel) : -1;
        const n = Array.isArray(a?.scenes) ? a.scenes.findIndex((g) => Array.isArray(g?.f) && g.f.includes(i)) : -1;
        return `${key}\n${Math.max(0, n)}`;
    };
    return { frames, names, albumEv, order, of, lead, rowOf, unpack: gal.tags.unpack, blocked: (n) => gal.tags.blocked(n) };
}

const top = (t, list) => {
    let best = ['', 0];
    for (const c of list) { const v = t.get(`${c}${list === HAIR ? '_hair' : '_eyes'}`) || 0; if (v > best[1]) best = [c, v]; }
    return best[1] >= SURE ? best[0] : '';
};

// Лицо кадра в удобный вид: теги по именам, пол, подпись цвета, прошло ли ворота. child — детский тег: лицо не берём вовсе
function describe(c, cg) {
    const [x, y, w, h, conf, packed, rating, ox, oy, side, cut] = c;
    const pairs = cg.unpack(packed);
    const t = new Map();
    for (let i = 0; i < pairs.length; i += 2) { const n = cg.names[pairs[i]]; if (n) t.set(n, pairs[i + 1] / 255); }
    const child = [...t].some(([n]) => cg.blocked(n));
    const g = (n) => t.get(n) || 0;
    const [, , q, e] = rating || [0, 0, 0, 0];
    const mouth = MOUTH.filter((n) => g(n) >= SURE);
    const ok = !child && e < 0.15 && q < 0.35 && !mouth.length;
    const gender = g('1girl') >= 0.5 ? 'f' : Math.max(g('1boy'), g('male_focus')) >= 0.5 ? 'm' : '';
    const hair = top(t, HAIR);
    const eyes = top(t, EYES);
    const uneasy = UNCALM.reduce((a, n) => a + g(n), 0);
    return { box: [x, y, w, h], fw: Math.max(w, h), head: [ox, oy, side], cut: !!cut, e, q, t, ok, child, gender, sig: [HG[hair] || hair || '?', EG[eyes] || eyes || '?'], uneasy };
}

// Хуже — выше штраф: оценка разметчика, лицо не в покое, закрытые глаза, поцелуй, лицо в толпе кадра или у края; лучше — смотрит на нас и крупнее
function penalty(c, crowd) {
    const g = (n) => c.t.get(n) || 0;
    return c.e + c.q * 0.5 + c.uneasy * 0.5 + 0.8 * g('closed_eyes') + 0.8 * g('kiss') + (crowd ? 1 : 0) + (c.cut ? 0.5 : 0)
        - 0.4 * g('looking_at_viewer') - 0.2 * g('solo') - Math.min(c.fw, 200) / 1000;
}

// Главный (cg.lead — спрятанный из ряда «Кто в сцене» или лидер отряда с начала) — в каждой своей сцене по определению, поэтому
// ему своё правило: только одна группа, самая большая по сценам, и «везде» ему не запрет (героиня, что есть в каждой сцене, и есть
// «везде»), если он есть почти во всех её сценах (LEAD_SHARE), она — хотя бы в LEAD_COVER его сцен с лицами и сцен не меньше
// LEAD_MIN. У героев-мужчин доля 0,50–0,63 (её сцены с другими — без него), у героинь 0,85–1,00
const LEAD_SHARE = 0.85;
const LEAD_COVER = 0.4;
const LEAD_MIN = 3;

// opts.genderOf(p) — итоговый пол человека ('f' | 'm' | ''): правка владельца, слова игры, нейросеть (people.js); без него — пол
// из текста прохода (p.gender). → Map(человек → { rel, crop: [x, y, сторона, сторона], alts: [{ ev, rel, crop, r }], gender, nP, r })
// для тех, кому лицо досталось: nP — в скольких его сценах эта группа лиц, r — ключ сцены основного вида («альбом\nномер»)
function pick(shown, cg, opts = {}) {
    const out = new Map();
    if (!cg || !cg.frames.length) return out;
    const lead = cg.lead || new Set();
    const genderOf = new Map(shown.map((p) => [p.id, (opts.genderOf ? opts.genderOf(p) : p.gender) || '']));
    const rowOf = (c, album) => (cg.rowOf && album ? cg.rowOf(c.rel, album) : '');
    const crops = [];
    for (const fr of cg.frames) {
        const ds = fr.faces.map((c) => describe(c, cg));
        ds.forEach((c, i) => {
            if (c.child) return;
            const [hx, hy, hs] = c.head;
            const crowd = ds.some((o, j) => j !== i && o.box[0] < hx + hs && o.box[0] + o.box[2] > hx && o.box[1] < hy + hs && o.box[1] + o.box[3] > hy);
            crops.push({ ...c, rel: fr.rel, albums: fr.albums, crowd, pen: penalty(c, crowd) });
        });
    }
    // Группы: подпись (волосы, глаза, пол); глаза не видны («?») — к группе с теми же волосами, с которой больше общих сцен
    const groups = new Map();
    for (const c of crops) {
        if (c.sig[0] === '?') { c.cl = null; continue; }
        const k = `${c.sig[0]}|${c.sig[1]}|${c.gender || 'f'}`;
        (groups.get(k) || groups.set(k, { sig: c.sig, gender: c.gender || 'f', m: [] }).get(k)).m.push(c);
    }
    for (const [k, gr] of [...groups]) {
        if (gr.sig[1] !== '?') continue;
        const alts = [...groups.values()].filter((o) => o !== gr && o.sig[0] === gr.sig[0] && o.gender === gr.gender && o.sig[1] !== '?');
        if (!alts.length) continue;
        for (const c of gr.m) {
            const mine = new Set(c.albums);
            alts.sort((a, b) => b.m.filter((x) => x.albums.some((al) => mine.has(al))).length - a.m.filter((x) => x.albums.some((al) => mine.has(al))).length);
            alts[0].m.push(c);
        }
        groups.delete(k);
    }
    const cl = [...groups.values()].map((gr) => {
        const albums = new Set(gr.m.flatMap((c) => c.albums));
        for (const c of gr.m) c.cl = gr;
        return { ...gr, albums, f: gr.m.filter((c) => c.gender === 'f').length / gr.m.length, mm: gr.m.filter((c) => c.gender === 'm').length / gr.m.length };
    });
    const withCrops = new Set(crops.flatMap((c) => c.albums));
    const genderFits = (p, g) => { const s = genderOf.get(p.id); return (s !== 'f' || g.f >= 0.5) && (s !== 'm' || g.mm >= 0.5); };
    const common = (p, g) => { let n = 0; for (const a of g.albums) if (cg.of.get(p.id)?.has(a)) n++; return n; };
    const cand = [];
    const leadTop = new Map();
    for (const p of shown) {
        const pa = [...(cg.of.get(p.id) || [])].filter((a) => withCrops.has(a));
        if (!pa.length) continue;
        const isLead = lead.has(p.id);
        for (const g of cl) {
            const nP = common(p, g);
            if (!nP) continue;
            const nC = g.albums.size;
            const hasSafe = g.m.some((c) => c.ok && c.albums.some((a) => cg.of.get(p.id)?.has(a)));
            if (!(nP / nC >= 0.5 && nP >= 2 && genderFits(p, g) && (isLead || nC < 0.5 * Math.max(4, withCrops.size)) && hasSafe)) continue;
            const x = { p, g, nP, nC, score: (nP * nP) / nC };
            cand.push(x);
            if (isLead && (!leadTop.has(p.id) || nC > leadTop.get(p.id).nC)) leadTop.set(p.id, x);
        }
        const top = leadTop.get(p.id);
        if (top && (top.nP < LEAD_MIN || top.nP < LEAD_SHARE * top.nC || top.nP < LEAD_COVER * pa.length)) leadTop.delete(p.id);
    }
    // Ничья: другой человек из тех же сцен с не меньшим числом общих (и пол не разводит) — лицо не наше наверняка. Главного в ничьей
    // не считаем: он есть в каждой сцене, и его присутствие группу чужой не делает
    const clean = cand.filter((x) => (!lead.has(x.p.id) || leadTop.get(x.p.id) === x)
        && !shown.some((q) => q.id !== x.p.id && !lead.has(q.id) && common(q, x.g) >= x.nP && genderFits(q, x.g)));
    clean.sort((a, b) => b.score - a.score);
    const usedG = new Set();
    for (const { p, g, nP } of clean) {
        if (out.has(p.id) || usedG.has(g)) continue;
        usedG.add(g);
        const mine = g.m.filter((c) => c.ok && c.albums.some((a) => cg.of.get(p.id)?.has(a)));
        if (!mine.length) continue;
        mine.sort((a, b) => a.pen - b.pen);
        const cropOf = (c) => [c.head[0], c.head[1], c.head[2], c.head[2]];
        // Альбом вырезки — его, самый ранний по порядку сцен: по нему событие («найдено») и ключ сцены (скрытые теги)
        const albumOf = (c) => c.albums.filter((a) => cg.of.get(p.id)?.has(a)).sort((a, b) => (cg.order.get(a) ?? 1e9) - (cg.order.get(b) ?? 1e9))[0];
        // Ранние виды для «Без спойлеров»: только с событием сцены (его и проверяет «найдено»); по одному на сцену, раньше — вперёд
        const early = [];
        const seenEv = new Set();
        for (const c of [...mine].sort((a, b) => Math.min(...a.albums.map((x) => cg.order.get(x) ?? 1e9)) - Math.min(...b.albums.map((x) => cg.order.get(x) ?? 1e9)) || a.pen - b.pen)) {
            const album = albumOf(c);
            const ev = cg.albumEv.get(album);
            if (!ev || seenEv.has(ev)) continue;
            seenEv.add(ev);
            const r = rowOf(c, album);
            early.push({ ev, rel: c.rel, crop: cropOf(c), ...(r ? { r } : {}) });
            if (early.length >= ALTS) break;
        }
        // gender — пол группы лиц: по нему «Кто есть кто» ставит «её / его» тем, кому пол не назвали ни слова, ни нейросеть
        const r = rowOf(mine[0], albumOf(mine[0]));
        out.set(p.id, { rel: mine[0].rel, crop: cropOf(mine[0]), alts: early, gender: g.f >= 0.6 ? 'f' : g.mm >= 0.6 ? 'm' : '', nP, ...(r ? { r } : {}) });
    }
    return out;
}

module.exports = { load, pick, stamp, describe, penalty, MIN_FACE: faces.MIN_FACE };
