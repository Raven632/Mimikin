// Порядок и названия сцен — из самой игры. Галерея ставила сцены по имени первой картинки: концовки («ED1», «finale») и сцены из
// роликов оказывались не на своих местах, а названием служило японское или служебное имя события, хоть у игры есть свой список
// с названиями. Правила по порядку:
// 1) список самой игры — плагин комнаты воспоминаний (RecollectionMode MV и MZ) или сама комната: в каком порядке её события зовут сцены;
// 2) номера: в именах картинок (авторы нумеруют CG по сюжету) и в названиях одного ряда («Tale 1», «Tale 2», …);
// 3) порядок сюжета: в каком порядке автор заводил события игры;
// концовки — в конце (сцену из списка игры не двигаем: место ей дала игра).
// Здесь только порядок и названия: ни альбомы, ни их ключи от этого не меняются
const path = require('path');
const { keyName } = require('../utils/keyName.js');

// Комната воспоминаний по имени карты; карта внутри неё — тоже комната. «回想用», тестовые — карты самих сцен
const ROOM = /回想|鑑賞|recoll?ection|reminiscen|replay|flashback|memor(?:y|ies)|思い出|kaisou|gallery|ギャラリー|воспомин|вспомин|галере|erinnerung/i;
const NOT_ROOM = /用|test|テスト|测试|測試|debug|デバッグ/i;
const UP_MAX = 8;          // столько уровней вверх по дереву карт
const LIST_MIN = 4;        // список игры — это порядок, если в нём столько наших сцен…
const LIST_SHARE = 1 / 3;  // …и такая доля всех: иначе это меню на пару сцен
const SERIES = 3;          // номера — ряд, если разных столько
const NUMBERED = 0.5;      // картинки игры пронумерованы, если у такой доли сцен первая — из ряда
const ENDING = /\bendings?\b|\b(?:bad|good|true|normal|happy|game)[\s_-]*(?:end|over)\b|^end\s*\d*$|(?:^|[^a-z])ED\s?\d*(?=[^a-z]|$)|(?<!レ)エンド(?![ァ-ヶー])|エンディング|結末|结局|結局ルート|концовк|финал|\bfinale\b|epilogue|エピローグ|эпилог/;
// «ED» — только заглавными («red», «Bed» — не концовка), остальные слова — в любом регистре
const isEnding = (s) => { const t = String(s || ''); return ENDING.test(t) || ENDING.test(t.toLowerCase()); };
const collator = new Intl.Collator('en', { numeric: true });

// Источник сцены без страницы: ветки и страницы одного события стоят рядом
const rootOf = (id) => String(id || '').replace(/p\d+$/, '');

// Объект «ключ: { … }» из текста плагина: RecollectionMode (MV) держит список прямо в коде, строгим JSON с комментариями и лишними
// запятыми. Чужой код не выполняем — вырезаем по скобкам и читаем как данные
function objectAfter(text, key) {
    const at = text.search(new RegExp(`["']?${key}["']?\\s*:\\s*\\{`));
    if (at < 0) return null;
    const from = text.indexOf('{', at);
    let depth = 0, out = '';
    for (let i = from; i < text.length; i++) {
        const c = text[i];
        if (c === '"') {
            let j = i + 1;
            while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
            out += text.slice(i, j + 1);
            i = j;
            continue;
        }
        if (c === '/' && text[i + 1] === '/') { const e = text.indexOf('\n', i); if (e < 0) return null; i = e; continue; }
        if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i); if (e < 0) return null; i = e + 1; continue; }
        out += c;
        if (c === '{') depth++;
        else if (c === '}' && !--depth) break;
    }
    try { return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1')); } catch { return null; }
}

const clean = (s) => String(s ?? '').replace(/\\[A-Za-z]+\[[^\]]*\]|\\[{}$.|!><^]/g, '').replace(/\s+/g, ' ').trim();

// Список сцен плагина комнаты: [{ ce, title }] по порядку. read(относительный путь) — текст файла игры или null
async function pluginList(plugins, read) {
    const out = [];
    const add = (list) => { for (const x of Array.isArray(list) ? list : Object.values(list || {})) { const ce = Number(x?.common_event_id); if (ce > 0) out.push({ id: `ce${ce}`, title: clean(x.title) }); } };
    for (const p of plugins || []) {
        if (!p || p.status !== true || !/^RecollectionMode/.test(p.name || '')) continue;
        const prm = p.parameters || {};
        try {
            if (/^RecollectionModeMZ/.test(p.name)) {
                const file = String(prm.recoCgSettingList || '');
                if (/^[^/\\]+\.json$/i.test(file)) add(JSON.parse((await read(`img/system/${file}`) || 'null').replace(/^\uFEFF/, '')));
            } else if (prm.Recollections) add((JSON.parse(prm.Recollections) || []).map((x) => (typeof x === 'string' ? JSON.parse(x) : x)));
            else if (p.name === 'RecollectionMode') add(objectAfter(await read(`js/plugins/${p.name}.js`) || '', 'rec_cg_set'));
        } catch { /* чужой формат — без списка */ }
        if (out.length) break;
    }
    return out;
}

// Комната воспоминаний без плагина: в каком порядке её события зовут сцены (в меню — по порядку пунктов). Само событие — тоже сцена:
// бывает, что комната показывает её прямо на месте. Комната — карта с таким именем (или внутри такой), где не меньше LIST_MIN наших
// сцен (ids): у «воспоминания» на одну сцену порядка нет. Порядок событий — какой ближе к номерам общих событий: по рядам на карте
// (сверху вниз, слева направо) или по номерам: одни авторы расставляют сцены по комнате, другие заводят подряд где придётся
function roomList(world, ids) {
    const maps = world?.maps || new Map();
    const isRoom = (id) => {
        if (NOT_ROOM.test(maps.get(id)?.name || '')) return false;
        for (let k = 0, m = maps.get(id); m && k < UP_MAX; k++, m = maps.get(m.up)) if (ROOM.test(m.name)) return true;
        return false;
    };
    const walk = (id, less) => {
        const out = new Set();
        for (const [ev, e] of [...maps.get(id).events].sort(less)) {
            e.pages.forEach((pg, i) => {
                if (ids.has(`m${id}e${ev}p${i}`)) out.add(`m${id}e${ev}p${i}`);
                for (const c of pg.scan?.calls || []) for (const x of wrapped(`ce${c.ce}`, world)) if (ids.has(x)) out.add(x);
            });
        }
        return [...out];
    };
    // Насколько порядок идёт за номерами общих событий: пар «раньше — меньше» больше, чем обратных
    const rising = (list) => {
        const n = list.filter((x) => x.startsWith('ce')).map((x) => Number(x.slice(2)));
        let sum = 0;
        for (let i = 0; i < n.length; i++) for (let j = i + 1; j < n.length; j++) sum += Math.sign(n[j] - n[i]);
        return sum;
    };
    const out = [];
    for (const [id] of [...maps].filter(([id]) => isRoom(id)).sort((a, b) => a[1].order - b[1].order || a[0] - b[0])) {
        const rows = walk(id, (a, b) => a[1].y - b[1].y || a[1].x - b[1].x || a[0] - b[0]);
        if (rows.length < LIST_MIN) continue;
        const nums = walk(id, (a, b) => a[0] - b[0]);
        out.push(...(rising(nums) > rising(rows) ? nums : rows));
    }
    return out.map((id) => ({ id, title: '' }));
}

// Общее событие и те, кого оно зовёт (до двух уровней): список часто зовёт обёртку с затемнением, а сцена — внутри неё
function wrapped(id, world) {
    const calls = (x) => (world?.ces?.get(Number(x.slice(2)))?.scan?.calls || []).map((c) => `ce${c.ce}`);
    const first = calls(id);
    return [...new Set([id, ...first, ...first.flatMap(calls)])];
}

// Место сцены в списке: сама, а если её там нет — та, что зовёт её, когда такая одна
function placesIn(list, world) {
    const at = new Map();
    list.forEach((x, i) => { if (!at.has(x.id)) at.set(x.id, i); });
    const via = new Map();
    for (const [id, i] of at) if (id.startsWith('ce')) for (const x of wrapped(id, world)) if (!at.has(x)) via.set(x, via.has(x) && via.get(x) !== i ? -1 : i);
    for (const [id, i] of via) if (i >= 0) at.set(id, i);
    return at;
}

// Порядок сюжета — порядок, в котором автор заводил события: общие события по номерам, потом карты по номерам. Сверено со списками
// самих игр (комнаты воспоминаний): он ближе к ним, чем имена картинок и чем путь по картам от старта игры
const story = (id) => {
    const ce = /^ce(\d+)$/.exec(id || '');
    if (ce) return [0, Number(ce[1]), 0];
    const m = /^m(\d+)e(\d+)p(\d+)$/.exec(id || '');
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};

// Собрать рядом: строки с одним ключом — к первой из них; внутри — по less, иначе как стояли
function gather(rows, keyOf, less = null) {
    const groups = new Map();
    const out = [];
    for (const r of rows) {
        const k = keyOf(r);
        if (!k) { out.push([r]); continue; }
        if (!groups.has(k)) { groups.set(k, []); out.push(groups.get(k)); }
        groups.get(k).push(r);
    }
    if (less) for (const g of groups.values()) g.sort(less);
    return out.flat();
}

// Ряд в названиях: начало до первого номера («Tale 1», «手紙15-1») — word; одна буква — не ряд. У номера впереди («01■…») word пустой
const seriesOf = (title) => {
    const m = /^(\D{0,14}?)\s*(\d{1,3})(?=\D|$)(.*)$/s.exec(String(title || ''));
    if (!m) return null;
    const plain = (t) => t.toLowerCase().replace(/[\s\d\p{P}\p{S}]+/gu, '');
    const word = plain(m[1]);
    return word.length === 1 && /[a-z]/.test(word) ? null : { word, n: Number(m[2]), rest: plain(m[3]) };
};
// Строка → её ряд в названиях, '' — не ряд. Номер впереди — общий счёт сцен («01■…», «02■…»), если номера почти не повторяются, а
// иначе у каждого имени счёт свой («1_Лили», «2_Лили», «1_Мира»)
function seriesIn(rows) {
    const of = new Map(rows.map((r) => [r, seriesOf(r.name)]));
    const lead = [...of.values()].filter((x) => x && !x.word);
    const common = lead.length <= 1.5 * new Set(lead.map((x) => x.n)).size;
    const keyOf = (r) => { const x = of.get(r); return x ? x.word || (common ? '#' : `#${x.rest}`) : ''; };
    const size = new Map();
    for (const r of rows) if (keyOf(r)) (size.get(keyOf(r)) || size.set(keyOf(r), new Set()).get(keyOf(r))).add(of.get(r).n);
    return (r) => (size.get(keyOf(r))?.size >= SERIES ? keyOf(r) : '');
}
const stemOf = (file) => { const m = /^(.*?)(\d+)[^/]*$/.exec(String(file || '')); return m ? { stem: m[1].toLowerCase(), n: Number(m[2]) } : null; };

// Порядок строк. rows — [{ id, title, name, file, album }] в порядке оглавления: событие, название, имя события, первая картинка
// (основа склейки), альбом. Ответ — те же строки по порядку показа; list — список игры (pluginList или roomList), пусто — без него
function orderRows(rows, list, world) {
    if (rows.length < 3) return rows.slice();
    const files = new Map();
    for (const r of rows) { const x = stemOf(r.file); if (x) (files.get(x.stem) || files.set(x.stem, new Set()).get(x.stem)).add(x.n); }
    const inSeries = (r) => { const x = stemOf(r.file); return !!x && files.get(x.stem).size >= SERIES; };
    const rowOf = seriesIn(rows);
    const places = placesIn(list || [], world);
    const isListed = (r) => places.has(r.id);
    const enough = rows.filter(isListed).length >= Math.max(LIST_MIN, LIST_SHARE * rows.length);
    const heads = new Map();      // альбом → его первая строка
    for (const r of rows) if (!heads.has(r.album)) heads.set(r.album, r);
    const byName = (a, b) => collator.compare(a.name, b.name);
    let base = rows.slice();
    const guests = new Map();     // первая строка альбома → сцены того же альбома, у которых своего места нет
    if (rows.filter((r) => inSeries(r) || rowOf(r)).length >= NUMBERED * rows.length) {
        base = rows.filter((r) => {
            const head = heads.get(r.album);
            if (r === head || rowOf(r) || (enough && isListed(r))) return true;
            (guests.get(head) || guests.set(head, []).get(head)).push(r);
            return false;
        });
    } else {
        // Места не знаем (бой, сцена без своего события) — сцена остаётся за соседом по оглавлению
        const place = new Map();
        let last = [-1, 0, 0];
        for (const r of rows) { last = story(r.id) || last; place.set(r, last); }
        base.sort((a, b) => { const x = place.get(a), y = place.get(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
    }
    base = gather(gather(base, (r) => rootOf(r.id)), rowOf, byName).flatMap((r) => [r, ...(guests.get(r) || [])]);
    const ending = (r) => isEnding(r.title) || isEnding(r.name);
    const last = (all) => [...all.filter((r) => !ending(r)), ...all.filter(ending)];
    if (!enough) return last(base);
    // Сцена не из списка — рядом со своей: из того же альбома или того же события; без своих — после списка
    const after = new Map(base.filter(isListed).map((r) => [r, []]));
    const rest = [];
    const byAlbum = new Map(), byEvent = new Map();      // последняя строка списка этого альбома и этого события
    for (const r of base) {
        const near = byAlbum.get(r.album) || (r.id && byEvent.get(rootOf(r.id)));
        if (after.has(r)) { byAlbum.set(r.album, r); byEvent.set(rootOf(r.id), r); } else if (near) after.get(near).push(r); else rest.push(r);
    }
    const listed = [...after.keys()].sort((a, b) => places.get(a.id) - places.get(b.id));
    // Номера в названиях важнее места в комнате: ряд встаёт по номерам на те же места
    for (const k of new Set(listed.map(rowOf).filter(Boolean))) {
        const own = listed.filter((r) => rowOf(r) === k).sort(byName);
        listed.forEach((r, i) => { if (rowOf(r) === k) listed[i] = own.shift(); });
    }
    return [...listed.flatMap((r) => [r, ...after.get(r)]), ...last(rest)];
}

const pictureOf = (rel) => path.posix.join(path.posix.dirname(rel || ''), path.posix.basename(rel || '').replace(/\.[^.]+$/, ''));

// Имя для разработчика: одно слово латиницей с подчёркиванием («evt_part2_p3», «act7_scene9»)
const CODE_NAME = /^(?=[^_]*_)[\x21-\x7e]+$/;
// Первая фраза сцены — вместо такого имени: без приклеенного «Имя: », и только если в ней есть что читать
const phraseOf = (text) => {
    const t = clean(text).replace(/^[\p{L}\p{N}][\p{L}\p{N} '’.-]{0,24}[:：]\s*(?=\S)/u, '');
    return (t.match(/\p{L}/gu) || []).length >= 6 ? t.slice(0, 60) : '';
};

// Порядок и названия строк вкладки «Сцены» — в оглавление. Номер места o — у альбома, а у альбома с несколькими сценами — у каждой
// из них: сами альбомы остаются по именам картинок (вкладка CG), по местам сцены расставляют galleryView.js и placesOf.
// idOf(альбом, номер сцены) — её событие, fileOf(альбом, номер) — первая картинка, plugin — список плагина (pluginList)
// late у сцены — поздний гость альбома (сборка нашла её событие после всех): правило порядка выбирается по доле сцен, и такие гости сбили бы
// его остальным. Порядок и названия считаем без них, а их ставим рядом со своими
function arrange(index, { idOf, fileOf, plugin = [], world = null }) {
    const rows = [];
    for (const a of index.albums) {
        if (!a.script || a.kind === 'dialogue') continue;
        const one = (at, n) => {
            const name = at.t || a.title || keyName(a.key);
            rows.push({ at, album: a, id: idOf(a, n), name, title: name, sum: at.sum, file: pictureOf(fileOf(a, n)), late: !!at.late });
        };
        if (Array.isArray(a.scenes) && a.scenes.length) a.scenes.forEach(one); else one(a, 0);
    }
    const rename = (r, title) => { r.title = title; if (r.at.t) r.at.t = title; else r.at.title = title; };
    for (const r of rows) if (CODE_NAME.test(r.name)) { const t = phraseOf(r.sum?.f); if (t) rename(r, t); }
    const main = rows.filter((r) => !r.late);
    // Название из списка игры — её собственное; у обёртки на несколько сцен оно ни одной из них не подходит
    const at = placesIn(plugin, world);
    const by = new Map();
    for (const r of main) if (at.has(r.id)) (by.get(at.get(r.id)) || by.set(at.get(r.id), []).get(at.get(r.id))).push(r);
    for (const [i, list] of by) {
        const own = list.filter((r) => r.id === plugin[i].id);
        const r = own.length ? own[0] : list.length === 1 ? list[0] : null;
        if (r && /\p{L}/u.test(plugin[i].title)) rename(r, plugin[i].title);
    }
    const list = plugin.length ? plugin : roomList(world, new Set(main.map((r) => r.id).filter(Boolean)));
    const out = orderRows(main, list, world);
    // Поздний гость — за последней сценой того же события, нет её — того же альбома, нет и её — за соседом по оглавлению
    rows.forEach((r, n) => {
        if (!r.late) return;
        let i = r.id ? out.findLastIndex((x) => rootOf(x.id) === rootOf(r.id)) : -1;
        if (i < 0) i = out.findLastIndex((x) => x.album === r.album);
        out.splice((i < 0 ? out.indexOf(rows[n - 1]) : i) + 1, 0, r);
    });
    out.forEach((r, i) => { r.at.o = i; });
    return rows;
}

// Подпись альбома картинок без сцены: у файла «ev03_2» имени для человека нет, но его показывает событие — подпись — название той
// сцены, а нет её — имя события или карты. Только если все показы картинок альбома дают одно и то же: неверная подпись хуже пустой.
// rows — строки сцен (arrange), usesOf(файл) — { by, from }: события, которые его показывают, и откуда их зовут, sources — события,
// titleOf(источник) — имя события или карты
function nameAlbums(index, { rows, usesOf, sources = [], titleOf }) {
    const scene = new Map(rows.filter((r) => r.id && !r.late && !CODE_NAME.test(r.title)).map((r) => [r.id, r.title]));
    const byId = new Map(sources.map((s) => [s.id, s]));
    const titles = (u) => [u.by, u.from].map((ids) => new Set([...ids].map((id) => scene.get(id) || ''))).find((set) => set.size === 1 && !set.has(''))
        || new Set([...u.by].map((id) => (byId.has(id) ? titleOf(byId.get(id)) : '')));
    let named = 0;
    for (const a of index.albums) {
        if (a.script || a.title || a.loose || a.spine || a.live2d || !['cg', 'animation'].includes(a.kind) || /^(?:events|scenes)\//.test(a.key) || /\s/.test(keyName(a.key))) continue;
        const uses = a.files.map(usesOf).filter(Boolean);
        const all = new Set(uses.flatMap((u) => [...titles(u)]));
        const [label] = all;
        if (all.size !== 1 || !label || CODE_NAME.test(label) || (label.match(/\p{L}/gu) || []).length < 2) continue;
        a.label = label;
        named++;
    }
    return named;
}

// Место каждой сцены вкладки «Сцены» (arrange): Map(«ключ альбома\nномер сцены» → o). null — места есть не у всех (прежнее оглавление):
// тогда порядок — альбомы как стоят. То же правило у галереи игры (galleryView.js, sceneRows): порядок сцен во всех окнах один
function placesOf(albums) {
    const out = new Map();
    for (const a of albums || []) {
        if (!a || !a.script || a.kind === 'dialogue') continue;
        (Array.isArray(a.scenes) && a.scenes.length ? a.scenes : [a]).forEach((x, n) => out.set(`${a.key}\n${n}`, x?.o));
    }
    return [...out.values()].every(Number.isInteger) ? out : null;
}

module.exports = { pluginList, roomList, orderRows, arrange, placesOf, nameAlbums, isEnding };
