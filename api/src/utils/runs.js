// Прохождения в «Пути» (utils/journal.js): чистые функции без диска. Правила записи — в шапке journal.js (П1–П13).
// seen.json — «увиденное» без лимита: таблица прохождений (lines) и всё, что человек видел, с номерами прохождений (in).
// Номер прохождения — id из сейва ($gameSystem._rpgLine); «Прохождение N» в интерфейсе — поле n таблицы.

const LEGACY = 'legacy';
// Первая точка прохождения не позже стольких секунд игры — настоящая «Новая игра», позже — загрузка сейва без номера (П12, раскладка)
const NEW_RUN_PLAYTIME = 60;
// Запуск без «Новой игры» становится прохождением со второй карты или с этих секунд игры (П2)
const BOOT_RUN_PLAYTIME = 300;
const LOAD_BACK = 15 * 60;
const MAX_KEYS = 50000;
const MIN_OWN_ENTRIES = 3;

const canon = (lines, id) => (lines && lines[id] && lines[id].same) || id;
const has = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);

// Ключи — без прототипа: сцена с ключом «__proto__» не особая
const dict = (src) => Object.assign(Object.create(null), src && typeof src === 'object' && !Array.isArray(src) ? src : {});
function emptySeen() {
    return { v: 1, upto: 0, lines: dict(), maps: dict(), scenes: dict(), cheat: dict(), endings: dict(), pairs: dict() };
}
function normalizeSeen(raw) {
    const s = emptySeen();
    s.upto = Number(raw.upto) || 0;
    for (const k of ['lines', 'maps', 'scenes', 'cheat', 'endings', 'pairs']) s[k] = dict(raw[k]);
    return s;
}

// Номер прохождения в интерфейсе: у «Раньше» он 0 всегда, у остальных — когда была первая настоящая запись
function numberOf(seen, line) {
    const id = canon(seen.lines, line || LEGACY);
    if (id === LEGACY) return 0;
    const n = seen.lines[id]?.n;
    return Number.isInteger(n) ? n : undefined;
}
const nextN = (lines) => Object.values(lines).reduce((m, r) => (Number.isInteger(r?.n) && r.n > m ? r.n : m), 0) + 1;
// Запуск игры без «Новой игры» и без номера: в «Пути» его записей не видно
const hidden = (seen, line) => { const r = seen.lines[canon(seen.lines, line || LEGACY)]; return !!r && r.how === 'boot' && r.n === undefined; };

// П9: прохождение последней по времени записи, у которого есть номер или которое начато «Новой игрой»
function currentOf(entries, seen) {
    for (let i = entries.length - 1; i >= 0; i--) {
        const id = canon(seen.lines, entries[i].line || LEGACY);
        const r = seen.lines[id];
        if (id === LEGACY ? (r?.n !== undefined || entries[i].kind !== 'start') : (r && (r.n !== undefined || r.how === 'new'))) return id;
    }
    return '';
}

// Занести запись в «увиденное» (e.line — уже своё, не двойник). → true, если seen изменился
function absorb(seen, e) {
    let dirty = false;
    const at = Number(e.at) || 0;
    const line = canon(seen.lines, e.line || LEGACY);
    let row = seen.lines[line];
    const room = (sec) => Object.keys(sec).length < MAX_KEYS || (console.error('[Путь] увиденное переполнено'), false);
    if (!row) { row = seen.lines[line] = { at, how: line === LEGACY ? undefined : (e.kind === 'start' ? e.how : 'old') }; if (row.how === undefined) delete row.how; dirty = true; }
    // upto сам файл не пишет: иначе seen.json переписывался бы на каждой записи; потерянный сдвиг докатывается (absorb идемпотентен)
    if (at > seen.upto) seen.upto = at;
    const mapId = Number(e.mapId) || 0;
    if (e.kind === 'start') {
        if (row.how === 'boot' && row.m0 === undefined && mapId) { row.m0 = mapId; dirty = true; }
        return dirty;
    }
    // П2: номер — первой настоящей записи; запуск без «Новой игры» — со второй карты или с BOOT_RUN_PLAYTIME
    if (row.n === undefined) {
        if (line === LEGACY) { row.n = 0; dirty = true; }
        else if (row.how === 'boot') {
            if (row.m0 === undefined && mapId) { row.m0 = mapId; dirty = true; }
            if ((mapId && row.m0 !== undefined && mapId !== row.m0) || (Number(e.playtime) || 0) >= BOOT_RUN_PLAYTIME) { row.n = nextN(seen.lines); dirty = true; }
        } else { row.n = nextN(seen.lines); dirty = true; }
    }
    const into = (sec, key, extra) => {
        let r = sec[key];
        if (!r) { if (!room(sec)) return null; r = sec[key] = { at, in: [], ...extra }; dirty = true; }
        else if (at && at < r.at) { r.at = at; dirty = true; }
        if (!r.in.includes(line)) { r.in.push(line); dirty = true; }
        return r;
    };
    if (mapId) {
        const m = seen.maps[mapId];
        if (!m) { if (room(seen.maps)) { seen.maps[mapId] = { at, in: e.kind === 'map' ? [line] : [] }; dirty = true; } }
        else {
            if (at && at < m.at) { m.at = at; dirty = true; }
            if (e.kind === 'map' && !m.in.includes(line)) { m.in.push(line); dirty = true; }
        }
    }
    if (e.kind === 'scene' && e.key) {
        if (e.cheat) into(seen.cheat, e.key);
        else {
            const had = seen.cheat[e.key];
            const r = into(seen.scenes, e.key);
            // Честный показ переносит находку из «после читов» в настоящие
            if (r && had) { for (const l of had.in) if (!r.in.includes(l)) r.in.push(l); if (had.at < r.at) r.at = had.at; delete seen.cheat[e.key]; dirty = true; }
        }
    } else if (e.kind === 'ending' && e.key) {
        const r = into(seen.endings, e.key, { label: e.label || '' });
        if (r && e.label && !r.label) { r.label = e.label; dirty = true; }
    } else if (e.kind === 'choice' && e.label) {
        const k = `${e.label}\n${e.cancel ? '' : e.answer ?? ''}`;
        if (e.cancel || e.answer != null) {
            if (!has(seen.pairs, k)) { if (room(seen.pairs)) { seen.pairs[k] = at; dirty = true; } }
            else if (at > seen.pairs[k]) { seen.pairs[k] = at; dirty = true; }
        }
    }
    return dirty;
}

// П4: что с записью, если она вот-вот придёт. skip — было в этом прохождении, again — в другом, у которого есть номер
function repeatOf(seen, e) {
    const line = e.line;
    let ins = null;
    let honest = null;
    if (e.kind === 'map') ins = seen.maps[e.mapId]?.in;
    else if (e.kind === 'scene' && e.key) { honest = seen.scenes[e.key]?.in; ins = [...(honest || []), ...(seen.cheat[e.key]?.in || [])]; }
    else if (e.kind === 'ending' && e.key) ins = seen.endings[e.key]?.in;
    if (!ins) return { skip: false, again: false };
    // Честный показ сцены после показа читами в том же прохождении не повтор: он переносит находку из cheat в scenes
    if (e.kind === 'scene' && !e.cheat ? (honest || []).includes(line) : ins.includes(line)) return { skip: true, again: false };
    const base = e.kind === 'scene' ? honest || [] : ins;
    return { skip: false, again: !e.cheat && base.some((l) => l !== line && numberOf(seen, l) !== undefined && canon(seen.lines, l) !== line) };
}

// «Увиденное» в форме записей «Пути» (для «Кто есть кто», «Ещё не видели», подсказок): пусто, пока нет прохождения с номером (П6)
function seenEntriesOf(seen) {
    const rows = Object.values(seen.lines).filter((r) => Number.isInteger(r?.n));
    if (!rows.length) return [];
    const out = [{ kind: 'start', at: Math.min(...rows.map((r) => Number(r.at) || 0)) }];
    for (const [id, m] of Object.entries(seen.maps)) out.push({ kind: 'map', mapId: Number(id), at: m.at });
    for (const [key, s] of Object.entries(seen.scenes)) out.push({ kind: 'scene', key, at: s.at });
    for (const [key, s] of Object.entries(seen.cheat)) if (!has(seen.scenes, key)) out.push({ kind: 'scene', key, at: s.at, cheat: true });
    for (const [key, s] of Object.entries(seen.endings)) out.push({ kind: 'ending', key, label: s.label || '', at: s.at });
    for (const [k, at] of Object.entries(seen.pairs)) {
        const i = k.indexOf('\n');
        const label = k.slice(0, i);
        const answer = k.slice(i + 1);
        out.push(answer ? { kind: 'choice', label, answer, at } : { kind: 'choice', label, cancel: true, at });
    }
    return out.sort((a, b) => a.at - b.at);
}

// Комната воспоминаний — не сюжет: Amber Lane (12.11) начал пересказ с «Unlocked Room 1/2… отказались от всех воспоминаний —
// сцена на ферме, на пляже…». Карта — комната, если так её назвала сама игра (cheats.js, roomStatus → room.json), если имя
// комнатное (как ROOM в cheats.js) или если на ней не меньше ROOM_MIN выборов и сцен про воспоминание («Do you want to watch a
// flashback of …?», «回想しますか？»); её соседи с тем же именем и другим номером («Unlocked Room 1» к «… 2») — тоже.
// Тут же её знает и «Путь»: сцена комнаты после «Открыть все сцены» — не находка в любом прохождении (П7)
const ROOM_NAME = /回想|回[憶忆](?:部屋|室|の間|房|屋|空间|空間)|recoll?ection|memor(?:y|ies)\s*(?:room|hall)|hall of memor|gallery|ギャラリー|鑑賞(?:室|部屋)|\bcg\s*room\b|reminisc(?:ent|ence)\s*room|flashback|screening\s*room|recall\s*theater|комнат\S*\s+вос+поминани/iu;
// Про воспоминание: «回想», «flashback» — всегда; «思い出», «memory», «воспоминание» бывают и в сюжете — только рядом со сценой или
// просмотром («Посмотреть воспоминание о сцене?» — так выбор приходит в переведённой игре)
const REPLAY = /回想|回憶|回忆|recollect|flashback|replay|回放/i;
const MEMORY = /思い出|memor|reminisc|воспоминани|rückblick|erinnerung/i;
const WATCH = /scene|watch|view|見|看|观|сцен|смотр|szene|ansehen/i;
const replayLabel = (s) => REPLAY.test(s) || (MEMORY.test(s) && WATCH.test(s));
const ROOM_MIN = 2;
const roomKey = (s) => String(s || '').toLowerCase().replace(/[\d\s０-９]+/g, ' ').trim();
// Имя карты записи: у записи о карте оно бывает только в label
const mapName = (e) => e.map || (e.kind === 'map' ? e.label : '') || '';
function roomsOf(entries, named = []) {
    const names = new Set(named.map(roomKey).filter((k) => k.length >= 3));
    const ids = new Set();
    const replays = new Map();
    const placeOf = (e) => e.mapId ?? (mapName(e) || undefined);
    for (const e of entries) {
        const at = placeOf(e);
        if (at === undefined) continue;
        const name = mapName(e);
        if (name && (ROOM_NAME.test(name) || names.has(roomKey(name)))) ids.add(at);
        if ((e.kind === 'choice' || e.kind === 'scene') && replayLabel(e.label || '')) replays.set(at, (replays.get(at) || 0) + 1);
    }
    for (const [at, n] of replays) if (n >= ROOM_MIN) ids.add(at);
    // Соседи комнаты: то же имя без номера
    const keys = new Set(entries.filter((e) => ids.has(placeOf(e)) && mapName(e)).map((e) => roomKey(mapName(e))).filter((k) => k.length >= 3 && k !== 'map'));
    for (const e of entries) if (mapName(e) && keys.has(roomKey(mapName(e)))) ids.add(placeOf(e));
    return (e) => ids.has(placeOf(e));
}

// Старый «Путь» без номеров → прохождения (правило П10 в шапке utils/journal.js). points — { meta: Map<id, { line, at, playtime, parent }>, tree }
// из моментов (utils/marks.js readPointLines); table — таблица прохождений seen.json (если уже есть).
// → { entries: все записи с line, lines: таблица (без n — номера даст absorb), laid: id записей, которым line дан сейчас }
function layoutOld(entries, points, table = {}) {
    const meta = points?.meta || new Map();
    const tree = points?.tree || {};
    const lines = dict();
    for (const [k, v] of Object.entries(table || {})) lines[k] = { ...v };
    let kids = null;
    const lineOfPoint = (id) => {
        if (!id) return '';
        const own = meta.get(id)?.line;
        if (own) return own;
        let cur = tree[id];
        for (let i = 0; cur && i < 500; i++, cur = tree[cur]) { const l = meta.get(cur)?.line; if (l) return l; }
        if (!kids) {
            kids = new Map();
            for (const [child, parent] of Object.entries(tree)) { if (!parent) continue; if (!kids.has(parent)) kids.set(parent, []); kids.get(parent).push(child); }
        }
        const queue = [...(kids.get(id) || [])];
        const seenIds = new Set([id]);
        for (let i = 0; i < queue.length && i < 200; i++) {
            const c = queue[i];
            if (seenIds.has(c)) continue;
            seenIds.add(c);
            const l = meta.get(c)?.line;
            if (l) return l;
            for (const g of kids.get(c) || []) queue.push(g);
        }
        return '';
    };
    const out = entries.map((e) => ({ ...e }));
    const laid = new Set();
    const order = out.map((e, i) => i).sort((a, b) => (out[a].at - out[b].at) || (a - b));
    const lineAt = new Map();
    for (const i of order) if (out[i].line) lineAt.set(i, out[i].line);
    for (const i of order) if (!out[i].line) { const l = lineOfPoint(out[i].point); if (l) lineAt.set(i, l); }
    // Соседи: ближайшие слева и справа с прохождением — одно и то же
    const left = new Array(order.length).fill('');
    const right = new Array(order.length).fill('');
    let cur = '';
    order.forEach((i, p) => { if (lineAt.has(i)) cur = lineAt.get(i); left[p] = cur; });
    cur = '';
    for (let p = order.length - 1; p >= 0; p--) { if (lineAt.has(order[p])) cur = lineAt.get(order[p]); right[p] = cur; }
    order.forEach((i, p) => { if (!lineAt.has(i) && left[p] && left[p] === right[p]) lineAt.set(i, left[p]); });
    const found = new Set();
    // Номера, что уже стоят в записях (их дал сервер при записи): о них решено, двойниками их не делаем
    const explicit = new Set(out.filter((e) => e.line).map((e) => e.line));
    for (const i of order) {
        if (!out[i].line) { out[i].line = lineAt.get(i) || LEGACY; laid.add(out[i].id); }
        found.add(out[i].line);
    }
    // Двойники: прохождение по живым точкам, которое на деле загрузка сейва без номера или короткий заход
    const pointsOf = new Map();
    let newest = null;
    for (const [id, m] of meta) {
        if (!m.line) continue;
        if (!pointsOf.has(m.line)) pointsOf.set(m.line, []);
        pointsOf.get(m.line).push({ id, ...m });
        if (!newest || (m.at || 0) > (newest.at || 0)) newest = m;
        found.add(m.line);
    }
    const counts = new Map();
    for (const e of out) counts.set(e.line, (counts.get(e.line) || 0) + 1);
    const redirect = new Map();
    for (const id of found) {
        if (id === LEGACY || lines[id] || explicit.has(id)) continue;
        const pts = (pointsOf.get(id) || []).sort((a, b) => (a.at || 0) - (b.at || 0));
        const first = pts[0];
        let same = false;
        if (first && (Number(first.playtime) || 0) > NEW_RUN_PLAYTIME) {
            if (!first.parent) same = true;
            else same = (counts.get(id) || 0) < MIN_OWN_ENTRIES && newest?.line !== id;
        }
        if (same) { lines[id] = { same: LEGACY }; redirect.set(id, LEGACY); }
    }
    for (const e of out) {
        if (redirect.has(e.line)) { if (!laid.has(e.id)) laid.add(e.id); e.line = redirect.get(e.line); }
    }
    // Остальные — собственные; как началось, помнит запись start (если её писали)
    for (const id of found) {
        if (id === LEGACY || lines[id]) continue;
        const own = out.filter((e) => e.line === id);
        const st = own.find((e) => e.kind === 'start');
        const at = own.length ? Math.min(...own.map((e) => e.at)) : Math.min(...(pointsOf.get(id) || [{ at: 0 }]).map((p) => p.at || 0));
        const row = { at, how: st ? st.how : own.length ? 'old' : 'point' };
        if (row.how === 'boot' && st?.mapId) row.m0 = st.mapId;
        lines[id] = row;
    }
    return { entries: out, lines, laid };
}

// Начата ли игра всерьёз — одно правило для «Кто есть кто», подбора кадров и галереи (frontend/src/foundScenes.js, startedOf):
// сцена, концовка или выбор в «Пути», а без них — не меньше трёх карт. Короткий запуск «проверить, работает ли» игрой не считается,
// иначе после минуты запуска «Без спойлеров» закрывает почти всю галерею
function startedOf(entries) {
    const list = Array.isArray(entries) ? entries : [];
    return list.some((e) => e && (e.kind === 'scene' || e.kind === 'ending' || e.kind === 'choice')) || list.filter((e) => e && e.kind === 'map').length >= 3;
}

module.exports = {
    startedOf, LEGACY, NEW_RUN_PLAYTIME, BOOT_RUN_PLAYTIME, LOAD_BACK, canon, emptySeen, normalizeSeen, numberOf, hidden, currentOf, absorb,
    repeatOf, seenEntriesOf, layoutOld, roomsOf, replayLabel, ROOM_NAME, roomKey, mapName,
};
