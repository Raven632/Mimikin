// «Как открыть сцену»: где игра ставит условие ненайденной сцены — по командам событий, без сети и без денег. Окно игры
// спрашивает по одной сцене (GET /api/gallery/:id/unlock?ev=…), игра — карты, где есть ненайденные сцены (gameHints.state).
// Сцена галереи — ev альбома (gallery.js): m<карта>e<событие>p<страница> или ce<N>. Её страница ждёт свои условия (переключатели,
// переменная «от N», свой переключатель, предмет) и, бывает, «Если…» вокруг первой реплики или картинки; где каждое условие
// включает игра — ищем по всем картам, общим событиям и боям: 121 (переключатели), 122 (переменные), 123 (свой переключатель),
// 126 и 302 (предметы: получить, купить). Сейчас — из самого нового сейва человека. Чего не понять наверняка (условие ставит
// плагин или скрипт, страница выше перекрывает эту, условий много, «Если…» глубоко или не про числа) — { sure: false }:
// окно пишет «Условие сложное», а не гадает. Сцену общего события открывает любой понятный путь от игрока: страница события на карте,
// бой, применение предмета, само по переключателю — и выше по общим событиям-диспетчерам (routesOf). Комната воспоминаний и отладка —
// не путь (utils/serviceMaps.js и по строению, busyMaps). Папку игры только читаем
const fsp = require('fs').promises;
const path = require('path');
const gallery = require('./gallery.js');
const { readGameJson, dataStamp } = require('../utils/gameData.js');
const { parseSave, placeName } = require('../utils/saveprogress.js');
const personStores = require('../utils/personStores.js');
const { isSlotKey } = require('../utils/savestore.js');
const { isServiceMap } = require('../utils/serviceMaps.js');
const { keyName } = require('../utils/keyName.js');

// Сколько игр держать разобранными: окно игры спрашивает подряд по сценам одной игры, а разбор — чтение всех карт
const MEMO = 3;
// Команда «переключатели с … по …» бывает на тысячи номеров (сброс всего): дальше этого — не «включает именно этот»
const RANGE_MAX = 200;
// Больше стольких мест — пишем первые и «и ещё» (many): условие копится по всей игре
const WHERE_MAX = 6;
const NEED_MAX = 4;
const BRANCH_MAX = 2;
// Путь к сцене общего события: вверх по общим событиям, что её зовут (диспетчер сцен, цепочка частей), не дальше UP_MAX шагов и не
// больше ROUTES_MAX путей на сцену (у сцены «рыцаря» Frost Grove 119 зовущих): из понятных берём тот, где осталось меньше невыполненного
const UP_MAX = 4;
const ROUTES_MAX = 96;
// «Людная» карта: её события зовут не меньше BUSY_MIN сцен галереи и BUSY_SHARE всех. Так выглядит комната воспоминаний без слова в
// имени («Memory», «recall theater», «Screening Room», «Library»), но и настоящее место-развилка (обзор острова, лобби музея).
// Поэтому не выкидываем, а берём последней: путь с карты, что зовёт одну-две сцены, — то место, где сцена идёт в игре
const BUSY_MIN = 5;
const BUSY_SHARE = 0.15;
// Комната воспоминаний по строению: почти каждую (REPLAY_DUP) сцену людной карты зовёт ещё кто-то (busyMaps)
const REPLAY_DUP = 0.8;
// Как событие начинается: 0 — по кнопке, 1 и 2 — касанием, 3 и 4 — само (автозапуск, параллельно)
const HOW = ['talk', 'touch', 'touch', 'auto', 'auto'];
// Слот — по ключу, как в хранилище сейвов (savestore.isSlotKey): «RPG File1», у части игр MV «RPG <название игры> File3» (без
// этого у них «сейчас» не было: «Нужно X» без «у вас N»), «MZ_file1» у MZ. Файл — ключ через encodeURIComponent
const slotFile = (f) => {
    if (!f.endsWith('.json')) return false;
    try { return isSlotKey(decodeURIComponent(f.slice(0, -5))); } catch { return false; }
};

const asArray = (v) => (Array.isArray(v) ? v : []);
const unsure = () => ({ sure: false });
// Не уверен в условии, но место сцены известно — окно всё равно его называет («Условие сложное», а где — сказано), «Места» и «Как
// открыть» не спорят. Служебная карта, комната воспоминаний и карта без имени — не место. many — сцену зовут и с других карт (общее событие)
const unsureAt = (ix, at, many = false) => (at && Number.isInteger(at.id) && typeof at.map === 'string' && at.map && !ix.service?.has(at.id) && !ix.replay?.has(at.id) ? { sure: false, at: { ...at, ...(many ? { many: true } : {}) } } : unsure());
// Вариант выбора с условием плагина в тексте («en(v[9]>v[32])Давай», «if(s[5])…»: показать или дать выбрать, только если…) — условие,
// которого не разобрать: путь через такой вариант не понятен
const CHOICE_COND = /\b(?:en|if|show|hide|dis)\s*\(/i;
function choiceGuarded(list, at) {
    const open = [];
    for (let i = 0; i < at && i < list.length; i++) {
        const c = list[i];
        if (!c) continue;
        const ind = c.indent || 0;
        if (c.code === 102) open.push({ indent: ind, texts: asArray(c.parameters?.[0]), branch: -1 });
        else if (c.code === 402) { const top = open.findLast((x) => x.indent === ind); if (top) top.branch = Number(c.parameters?.[0]); }
        else if (c.code === 404) { while (open.length && open[open.length - 1].indent >= ind) open.pop(); }
    }
    const depth = list[at]?.indent || 0;
    return open.some((x) => x.indent < depth && x.branch >= 0 && CHOICE_COND.test(String(x.texts[x.branch] || '')));
}
const memo = new Map();

// Данные игры: data/*.json рядом с img (как у галереи), зашифрованные AES — расшифрованными (utils/gameData.js)
async function dataOf(id) {
    const root = await gallery.contentRoot(id);
    if (!root) return null;
    const file = (name) => path.join(root, 'data', name);
    const stamp = await dataStamp(root);
    if (!stamp) return null;
    return { root, stamp, read: (name) => readGameJson(root, file(name)) };
}

// Где команда стоит: { map, ev, page, name } на карте, { ce } в общем событии, { troop } в бою
const placeKey = (p) => (p.ce ? `c${p.ce}` : p.troop ? `t${p.troop}` : `m${p.map}e${p.ev}p${p.page}`);

// Индекс игры: кто включает переключатели, растит переменные, даёт предметы; кто зовёт общие события. Один на отметку System.json
async function indexOf(id) {
    const d = await dataOf(id);
    if (!d) return null;
    const hit = memo.get(id);
    // Разбор собран, пока галереи не было (запасной набор сцен в busyMaps): когда она появилась — собираем заново, иначе людные карты
    // и комнаты остались бы по запасному набору до вытеснения из памяти
    if (hit && hit.stamp === d.stamp && hit.done && hit.noGallery && await gallery.cached(id).catch(() => null)) memo.delete(id);
    else if (hit && hit.stamp === d.stamp) return hit.job;
    // Служебные карты по строению — часть разбора: кто ждёт этот же разбор, получает его уже с ними
    const job = build(d).then(async (ix) => { if (ix) await busyMaps(id, ix).catch(() => null); return ix; }).catch(() => null);
    if (memo.size >= MEMO && !memo.has(id)) memo.delete(memo.keys().next().value);
    const entry = { stamp: d.stamp, job, done: false };
    memo.set(id, entry);
    const out = await job;
    if (!out) memo.delete(id);
    else { entry.done = true; entry.noGallery = !!out.noGallery; }
    return out;
}

// Людные карты (см. BUSY_MIN) → ix.busy. Сцены — общие события альбомов галереи; галереи нет — общие события с картинкой (231)
async function busyMaps(id, ix) {
    const index = await gallery.cached(id).catch(() => null);
    ix.noGallery = !index;
    let scenes = new Set(asArray(index?.albums).filter((a) => a && a.kind !== 'dialogue').map(eventOfAlbum).filter((e) => /^ce\d+$/.test(e)).map((e) => Number(e.slice(2))));
    if (!scenes.size) scenes = new Set([...ix.ceLists].filter(([, list]) => list.some((c) => c?.code === 231)).map(([ce]) => ce));
    const byMap = new Map();
    for (const ce of scenes) for (const x of ix.callers.get(ce) || []) if (x.map) { if (!byMap.has(x.map)) byMap.set(x.map, new Set()); byMap.get(x.map).add(ce); }
    ix.busy = new Set([...byMap].filter(([, set]) => set.size >= BUSY_MIN && set.size >= BUSY_SHARE * scenes.size).map(([m]) => m));
    // Комната воспоминаний по строению: людная карта, где почти каждую сцену (REPLAY_DUP) зовёт ещё кто-то, а среди зовущих её карт эта
    // зовёт больше всех сцен (равно — тоже). По кругу: снятая карта больше не «зовёт ещё» (комната внутри комнаты)
    ix.replay = new Set();
    for (let round = 0; round < 4; round++) {
        const add = [];
        for (const m of ix.busy) {
            if (ix.service.has(m) || ix.replay.has(m)) continue;
            const set = byMap.get(m);
            if (!set) continue;
            let dup = 0;
            for (const ce of set) {
                const others = (ix.callers.get(ce) || []).filter((x) => x.map !== m && !(x.map && (ix.service.has(x.map) || ix.replay.has(x.map))));
                if ((others.length || (ix.effects.get(ce) || []).length) && others.every((x) => !x.map || (byMap.get(x.map)?.size || 0) <= set.size)) dup++;
            }
            if (dup >= REPLAY_DUP * set.size) add.push(m);
        }
        if (!add.length) break;
        for (const m of add) ix.replay.add(m);
    }
    // Предметы-«воспоминания»: BUSY_MIN и больше предметов, каждый зовёт свою сцену («Воспоминание 1…31», «Поющая раковина II»), —
    // набор для повтора, как комната; общее событие, что зовут BUSY_MIN предметов, — обработчик предметов («Item: Additional Effects»), а не
    // сцена. Ни то, ни другое — не путь. Навыки — нет: у врагов свой навык на каждую сцену боя («Wolf Ambush 1…4»), это и есть путь
    const uses = [...ix.effects].filter(([ce]) => scenes.has(ce)).map(([ce, list]) => [ce, list.filter((e) => e.kind === 'item')]).filter(([, list]) => list.length);
    const own = uses.filter(([, list]) => list.length === 1);
    ix.replayUse = new Set(own.length >= BUSY_MIN ? own.map(([, [e]]) => `item:${e.id}`) : []);
    ix.useHub = new Set(uses.filter(([, list]) => list.length >= BUSY_MIN).map(([ce]) => ce));
    // И карта, где события начинают BUSY_MIN разных боёв (301): так комната воспоминаний заново даёт бои со сценами
    const fights = new Map();
    for (const [t, list] of ix.meet) for (const x of list) if (!x.enc) { if (!fights.has(x.map)) fights.set(x.map, new Set()); fights.get(x.map).add(t); }
    for (const [m, set] of fights) if (set.size >= BUSY_MIN) ix.busy.add(m);
}

// Разбор игры уже собран на эту отметку System.json — спросить можно без ожидания. Золотая точка (people.readyOf) сборку не ждёт: у
// большой игры это чтение всех карт, секунды; не собран — она запускает сборку фоном и отвечает «ещё строится»
async function isReady(id) {
    const hit = memo.get(id);
    if (!hit?.done) return false;
    const d = await dataOf(id).catch(() => null);
    return !!d && d.stamp === hit.stamp;
}

async function build(d) {
    const sys = (await d.read('System.json')) || {};
    const infos = asArray(await d.read('MapInfos.json'));
    const ces = asArray(await d.read('CommonEvents.json'));
    const troops = asArray(await d.read('Troops.json'));
    const items = asArray(await d.read('Items.json'));
    const skills = asArray(await d.read('Skills.json'));
    const enemies = asArray(await d.read('Enemies.json'));
    const service = new Set();     // служебные карты (utils/serviceMaps.js: по имени в редакторе или на экране)
    const pagesOf = new Map();     // 'map,ev' → страницы события, что зовёт общее событие (пути к сценам не читают карту заново)
    const ceLists = new Map();     // общее событие → команды («Если…» вокруг вызова следующего)
    const troopPages = new Map();  // отряд → страницы боя
    const meet = new Map();        // отряд → [{ map }] — где с ним бьются: встречи на карте и «Начать бой» (301)
    const effects = new Map();     // общее событие → [{ kind: 'item' | 'skill', id, name, occasion }] — эффект 44 «общее событие»
    const setters = new Map();     // 'sw:<id>:on' | 'sw:<id>:off' | 'var:<id>' | 'item:<id>' → [{ place, op?, value? }]
    const callers = new Map();     // общее событие → [место команды 117 или reserveCommonEvent в скрипте, at — номер команды]
    const ceSelf = new Map();      // общее событие → свои переключатели, что оно включает (123 действует на позвавшее событие)
    const selfOn = new Map();      // 'map,ev,ch' → [место] — 123 внутри самого события
    const mapNames = new Map();
    const events = new Map();      // 'map,ev' → { name, calls: Set(ce) } — для своих переключателей через общие события
    const put = (key, entry) => { if (!setters.has(key)) setters.set(key, []); setters.get(key).push(entry); };
    const call = (ce, place, at) => {
        if (!callers.has(ce)) callers.set(ce, []);
        callers.get(ce).push({ ...place, at });
        if (place.map) events.get(`${place.map},${place.ev}`)?.calls.add(ce);
    };
    const scan = (list, place) => {
        const cmds = asArray(list);
        for (let i = 0; i < cmds.length; i++) {
            const c = cmds[i];
            if (!c || !Array.isArray(c.parameters)) continue;
            const p = c.parameters;
            if (c.code === 121) {
                const [from, to, value] = p;
                if (Number.isInteger(from) && Number.isInteger(to) && to >= from && to - from < RANGE_MAX) for (let s = from; s <= to; s++) put(`sw:${s}:${value === 0 ? 'on' : 'off'}`, { place });
            } else if (c.code === 122) {
                const [from, to, op, type] = p;
                if (!Number.isInteger(from) || !Number.isInteger(to) || to < from || to - from >= RANGE_MAX) continue;
                // set — задать, add — прибавить; число — только у «константы», у остального (переменная, случайное, скрипт) — не знаем
                const kind = op === 0 ? 'set' : op === 1 ? 'add' : op === 3 ? 'mul' : '';
                if (!kind) continue;
                const value = type === 0 && Number.isFinite(p[4]) ? p[4] : type === 2 && Number.isFinite(p[5]) ? p[5] : null;
                for (let v = from; v <= to; v++) put(`var:${v}`, { place, op: kind, value });
            } else if (c.code === 123) {
                if (p[1] !== 0) continue;
                if (place.ce) { if (!ceSelf.has(place.ce)) ceSelf.set(place.ce, new Set()); ceSelf.get(place.ce).add(p[0]); }
                else if (place.map) { const k = `${place.map},${place.ev},${p[0]}`; if (!selfOn.has(k)) selfOn.set(k, []); selfOn.get(k).push({ place }); }
            } else if (c.code === 126) {
                if (p[1] === 0 && Number.isInteger(p[0])) put(`item:${p[0]}`, { place });
            } else if (c.code === 302 || c.code === 605) {
                // Магазин: [вид (0 — предмет), номер, …]
                if (p[0] === 0 && Number.isInteger(p[1])) put(`item:${p[1]}`, { place, shop: true });
            } else if (c.code === 117) {
                // at — номер команды: «Если…» вокруг именно этого вызова (в одной странице их бывает несколько)
                if (Number.isInteger(p[0])) call(p[0], place, i);
            } else if ((c.code === 355 || c.code === 655) && typeof p[0] === 'string') {
                for (const m of p[0].matchAll(/reserveCommonEvent\(\s*(\d+)\s*\)/g)) call(Number(m[1]), place, i);
            } else if (c.code === 301 && p[0] === 0 && Number.isInteger(p[1]) && place.map) {
                if (!meet.has(p[1])) meet.set(p[1], []);
                meet.get(p[1]).push({ map: place.map });
            }
        }
    };
    for (const info of infos) {
        if (!info || !Number.isInteger(info.id)) continue;
        const map = await d.read(`Map${String(info.id).padStart(3, '0')}.json`);
        if (!map) continue;
        mapNames.set(info.id, placeName(map.displayName) || placeName(info.name) || String(info.name || '').trim() || null);
        if (isServiceMap(info.name, map.displayName)) service.add(info.id);
        for (const e of asArray(map.encounterList)) {
            if (!e || !Number.isInteger(e.troopId)) continue;
            if (!meet.has(e.troopId)) meet.set(e.troopId, []);
            meet.get(e.troopId).push({ map: info.id, enc: true });
        }
        for (const ev of asArray(map.events)) {
            if (!ev || !Number.isInteger(ev.id)) continue;
            const k = `${info.id},${ev.id}`;
            events.set(k, { name: eventName(ev.name), calls: new Set() });
            const n = callers.size;
            asArray(ev.pages).forEach((pg, page) => pg && scan(pg.list, { map: info.id, ev: ev.id, page, name: eventName(ev.name), trigger: pg.trigger }));
            if (events.get(k).calls.size || callers.size !== n) pagesOf.set(k, asArray(ev.pages));
        }
    }
    for (const c of ces) if (c && Number.isInteger(c.id)) { ceLists.set(c.id, asArray(c.list)); scan(c.list, { ce: c.id }); }
    for (const t of troops) if (t && Number.isInteger(t.id)) { troopPages.set(t.id, asArray(t.pages)); asArray(t.pages).forEach((pg, page) => pg && scan(pg.list, { troop: t.id, page })); }
    // Предмет и навык с эффектом «общее событие»: сцену зовёт их применение
    for (const [list, kind] of [[items, 'item'], [skills, 'skill']]) {
        for (const x of list) {
            if (!x || !Number.isInteger(x.id)) continue;
            for (const e of asArray(x.effects)) {
                if (e?.code !== 44 || !Number.isInteger(e.dataId)) continue;
                if (!effects.has(e.dataId)) effects.set(e.dataId, []);
                effects.get(e.dataId).push({ kind, id: x.id, name: String(x.name || '').trim(), occasion: x.occasion ?? 0 });
            }
        }
    }
    // Навык врага: кто из врагов его применяет и в каких отрядах они
    const enemySkill = new Map();
    for (const e of enemies) for (const a of asArray(e?.actions)) if (a && Number.isInteger(a.skillId)) { if (!enemySkill.has(a.skillId)) enemySkill.set(a.skillId, new Set()); enemySkill.get(a.skillId).add(e.id); }
    const troopsOf = new Map();
    for (const t of troops) for (const m of asArray(t?.members)) if (m && Number.isInteger(m.enemyId)) { if (!troopsOf.has(m.enemyId)) troopsOf.set(m.enemyId, new Set()); troopsOf.get(m.enemyId).add(t.id); }
    return {
        sys, setters, callers, ceSelf, selfOn, mapNames, events, service, pagesOf, ceLists, troopPages, meet, effects, enemySkill, troopsOf,
        ces: new Map(ces.filter((c) => c && Number.isInteger(c.id)).map((c) => [c.id, { name: String(c.name || ''), trigger: c.trigger || 0, switchId: c.switchId || 0 }])),
        troops: new Map(troops.filter((t) => t && Number.isInteger(t.id)).map((t) => [t.id, String(t.name || '')])),
        items: new Map(items.filter((x) => x && Number.isInteger(x.id)).map((x) => [x.id, String(x.name || '')])),
        read: d.read,
    };
}

const NOW_MEMO = 32;
const nowMemo = new Map();   // файл сейва → { at, size, value }

// Что сейчас в самом новом сейве человека: переключатели, переменные, свои переключатели, предметы и карта, где он сохранился
// (mapId: «Спросить игру» считает её увиденной и с неё начинает «Застрял»). Сейва нет — null
async function nowOf(id, person) {
    let root;
    try { root = personStores.storesFor(person).root; } catch { return null; }
    const dir = path.join(root, path.basename(id));
    const names = (await fsp.readdir(dir).catch(() => [])).filter(slotFile);
    let best = null;
    for (const f of names) {
        const st = await fsp.stat(path.join(dir, f)).catch(() => null);
        if (st && (!best || st.mtimeMs > best.at)) best = { f, at: st.mtimeMs, size: st.size };
    }
    if (!best) return null;
    // Вкладка «Кто есть кто» опрашивает сервер раз в 2 с, пока «Пути» нет, — большой сейв каждый раз не разбираем: по файлу, времени и размеру
    const file = path.join(dir, best.f);
    const memo = nowMemo.get(file);
    if (memo && memo.at === best.at && memo.size === best.size) return memo.value;
    let save;
    try { save = parseSave(await fsp.readFile(file, 'utf8')); } catch { return null; }
    // MV хранит массивы с циклами как { "@a": […] } (JsonEx)
    const arr = (x) => { const v = x?._data; return Array.isArray(v) ? v : Array.isArray(v?.['@a']) ? v['@a'] : []; };
    const sw = arr(save?.switches);
    const vr = arr(save?.variables);
    const self = save?.selfSwitches?._data && typeof save.selfSwitches._data === 'object' ? save.selfSwitches._data : {};
    const items = save?.party?._items && typeof save.party._items === 'object' ? save.party._items : {};
    const mapId = Number.isInteger(save?.map?._mapId) && save.map._mapId > 0 ? save.map._mapId : null;
    // Где стоит герой и кто в отряде — для «Что делать дальше?» (ask.js): «рядом Старик», «Ария, 5 уровень»
    const list = (v) => (Array.isArray(v) ? v : Array.isArray(v?.['@a']) ? v['@a'] : []);
    const actors = list(save?.actors?._data);
    const ids = list(save?.party?._actors);
    const party = ids.map((n) => actors[n]).filter((a) => a && typeof a._name === 'string' && a._name.trim())
        .slice(0, 8).map((a) => ({ name: a._name.trim(), level: Number.isInteger(a._level) ? a._level : null }));
    const at = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
    const value = {
        // Номера героев отряда — «Кто есть кто» встречает их, когда «Пути» нет (people.view)
        partyIds: ids.filter(Number.isInteger),
        sw: (n) => !!sw[n],
        vr: (n) => (Number.isFinite(vr[n]) ? vr[n] : 0),
        // Значение как есть — строка или число (лист героини от самой игры, peopleSheet: «初陣», «好き»); нет — null
        raw: (n) => (typeof vr[n] === 'string' || Number.isFinite(vr[n]) ? vr[n] : null),
        self: (k) => !!self[k],
        item: (n) => (Number.isFinite(items[n]) ? items[n] : 0),
        mapId,
        x: at(save?.player?._x),
        y: at(save?.player?._y),
        party,
        gold: Number.isFinite(save?.party?._gold) ? save.party._gold : null,
        // Отпечаток того, от чего зависят условия страниц: включённые переключатели, значения, свои переключатели, предметы в сумке
        // (кеш ответов «Спросить игру»: другой сейв — другое увиденное)
        sig: () => JSON.stringify([sw.flatMap((v, i) => (v ? [i] : [])), vr, Object.keys(self).filter((k) => self[k]).sort(),
            Object.keys(items).filter((k) => items[k] > 0).sort()]),
    };
    if (nowMemo.size >= NOW_MEMO) nowMemo.delete(nowMemo.keys().next().value);
    nowMemo.set(file, { at: best.at, size: best.size, value });
    return value;
}

// Условия страницы события → [{ kind, id, want, eq? }] или null — такое не разобрать (герой в отряде)
function pageNeeds(c) {
    if (!c) return [];
    if (c.actorValid) return null;
    const out = [];
    if (c.switch1Valid) out.push({ kind: 'sw', id: c.switch1Id, want: true });
    if (c.switch2Valid && !(c.switch1Valid && c.switch2Id === c.switch1Id)) out.push({ kind: 'sw', id: c.switch2Id, want: true });
    if (c.variableValid) out.push({ kind: 'var', id: c.variableId, want: c.variableValue || 0 });
    if (c.selfSwitchValid) out.push({ kind: 'self', id: String(c.selfSwitchCh || 'A'), want: true });
    if (c.itemValid) out.push({ kind: 'item', id: c.itemId, want: 1 });
    return out;
}

// «Если…» (111), внутри которых стоит команда at. Ветка «Иначе» (411) — наоборот. → условия или null (не про переключатель, число,
// свой переключатель или предмет; глубже BRANCH_MAX; «иначе» у числа)
function branchNeeds(list, at) {
    const open = [];
    for (let i = 0; i < at && i < list.length; i++) {
        const c = list[i];
        if (!c) continue;
        if (c.code === 111) open.push({ indent: c.indent || 0, p: c.parameters || [], other: false });
        else if (c.code === 411) { const top = open.findLast((x) => x.indent === (c.indent || 0)); if (top) top.other = true; }
        else if (c.code === 412) { while (open.length && open[open.length - 1].indent >= (c.indent || 0)) open.pop(); }
    }
    const depth = list[at]?.indent || 0;
    const around = open.filter((x) => x.indent < depth);
    if (around.length > BRANCH_MAX) return null;
    const out = [];
    for (const { p, other } of around) {
        if (p[0] === 0) out.push({ kind: 'sw', id: p[1], want: (p[2] === 0) !== other });
        else if (p[0] === 1 && p[2] === 0 && !other && Number.isFinite(p[3]) && [0, 1, 3].includes(p[4])) out.push({ kind: 'var', id: p[1], want: p[4] === 3 ? p[3] + 1 : p[3], ...(p[4] === 0 ? { eq: true } : {}) });
        else if (p[0] === 2 && !other && p[2] === 0) out.push({ kind: 'self', id: String(p[1]), want: true });
        else if (p[0] === 8 && !other) out.push({ kind: 'item', id: p[1], want: 1 });
        else return null;
    }
    return out;
}

// Первая реплика или картинка страницы: с неё сцена и начинается
const firstShow = (list) => asArray(list).findIndex((c) => c && (c.code === 101 || c.code === 231));
const condKeys = (c) => {
    const n = pageNeeds(c);
    return n && n.map((x) => (x.kind === 'var' ? { k: `v${x.id}`, v: x.want } : { k: `${x.kind}${x.id}` }));
};
// Страница выше (игра крутит старшую из выполненных) требует не больше, чем эта, — эта не запустится никогда
function shadowed(pages, p) {
    const mine = condKeys(pages[p]?.conditions);
    if (!mine) return true;
    for (let q = p + 1; q < pages.length; q++) {
        const theirs = pages[q] && condKeys(pages[q].conditions);
        if (!theirs) continue;
        if (theirs.every((x) => mine.some((y) => y.k === x.k && (x.v === undefined || y.v >= x.v)))) return true;
    }
    return false;
}

// Место для окна: { map: название карты | null, event: имя события | null, id?: номер карты }. Общее событие — там, откуда его зовут
// (до двух событий на картах, служебные не в счёт), иначе своим именем; бой — именем отряда. id — по нему маршрут ставит seen (был ли
// человек там: под замком «Без спойлеров» окно и игра называют только такие места)
function whereOf(ix, place) {
    if (place.map) return [{ map: ix.mapNames.get(place.map) || null, event: place.name || null, id: place.map }];
    if (place.ce) {
        const all = ix.callers.get(place.ce) || [];
        // Служебная карта (отладка, комната воспоминаний) — не место, где игрок ставит условие; зовут только оттуда — не ставит никто
        const from = all.filter((x) => x.map && !ix.service.has(x.map) && !ix.replay?.has(x.map));
        if (all.length && !from.length && all.every((x) => x.map)) return [];
        if (from.length && from.length <= 2) return from.map((x) => ({ map: ix.mapNames.get(x.map) || null, event: x.name || null, id: x.map }));
        return [{ map: null, event: ix.ces.get(place.ce)?.name || null }];
    }
    return [{ map: null, event: ix.troops.get(place.troop) || null }];
}

// Кто ставит условие: места, что включают переключатель, растят число, дают предмет. Своё место (сама сцена: страница, а у сцены
// общего события — и само общее событие, self.scene) не в счёт: там условие ставится после сцены
function settersOf(ix, need, self) {
    const mine = new Set([placeKey(self), ...[self.scene].flat().filter(Number.isInteger).map((ce) => placeKey({ ce }))]);
    let list;
    if (need.kind === 'sw') list = ix.setters.get(`sw:${need.id}:${need.want ? 'on' : 'off'}`) || [];
    else if (need.kind === 'item') list = ix.setters.get(`item:${need.id}`) || [];
    else if (need.kind === 'var') {
        // Растит до нужного: прибавляет или умножает, задаёт не меньше нужного (или равное, если ждут ровно столько), задаёт
        // неизвестно что (переменная, скрипт)
        list = (ix.setters.get(`var:${need.id}`) || []).filter((s) => (s.op === 'add' ? s.value === null || s.value > 0
            : s.op === 'mul' ? s.value === null || s.value > 1 : s.value === null || (need.eq ? s.value === need.want : s.value >= need.want)));
    } else {
        // Свой переключатель включает само событие — своими страницами или общим событием, которое оно зовёт
        const k = `${self.map},${self.ev},${need.id}`;
        list = [...(ix.selfOn.get(k) || [])];
        for (const ce of ix.events.get(`${self.map},${self.ev}`)?.calls || []) if (ix.ceSelf.get(ce)?.has(need.id)) list.push({ place: { ...self, page: -1 } });
        return list.filter((s) => !mine.has(placeKey(s.place))).length ? [{ map: ix.mapNames.get(self.map) || null, event: self.name || null, id: self.map }] : [];
    }
    const out = [];
    const seen = new Set();
    for (const s of list) {
        if (mine.has(placeKey(s.place))) continue;
        // Ставит только служебная карта (отладка, комната воспоминаний) — не ставит никто: игрок туда приходит после сцены
        if (s.place.map && (ix.service.has(s.place.map) || ix.replay?.has(s.place.map))) continue;
        for (const w of whereOf(ix, s.place)) {
            const k = `${w.map}\n${w.event}`;
            if (!seen.has(k)) { seen.add(k); out.push(w); }
        }
    }
    return out;
}

// Имя переключателя, переменной, предмета для окна. Похоже на название сцены (likeScene: «Alice garden seen» у сцены «Alice garden») —
// номер, как у безымянного: окно показывает его и под «Без спойлеров»
const nameOf = (ix, need, names) => {
    if (need.kind === 'self') return need.id;
    const clean = (s) => String(s || '').trim();
    const name = clean(need.kind === 'sw' ? asArray(ix.sys.switches)[need.id] : need.kind === 'var' ? asArray(ix.sys.variables)[need.id] : ix.items.get(need.id));
    return name && !(names && likeScene(names, name)) ? name : `#${need.id}`;
};
const valueNow = (now, need, self) => {
    if (!now) return null;
    if (need.kind === 'sw') return now.sw(need.id);
    if (need.kind === 'var') return now.vr(need.id);
    if (need.kind === 'item') return now.item(need.id);
    return now.self(`${self.map},${self.ev},${need.id}`);
};
const met = (need, v) => (v === null ? false : need.kind === 'var' ? (need.eq ? v === need.want : v >= need.want) : need.kind === 'item' ? v >= 1 : v === need.want);
// Сцену можно открыть сейчас: условие понятно наверняка и по сейву уже выполнено всё (золотая точка у лица, people.readyOf)
const isOpen = (a) => !!a?.sure && asArray(a.need).every((n) => met(n, n.now));

// Карты, где человек был, по его «Пути»: записи с картой и карты найденных сцен («карта:событие:длина»). Сцены после «Открыть все
// сцены» не в счёт — их гоняла комната воспоминаний, а не он
function seenMaps(entries) {
    const ok = asArray(entries).filter((e) => e && !(e.kind === 'scene' && e.cheat));
    const maps = new Set(ok.map((e) => Number(e.mapId) || 0).filter(Boolean));
    for (const e of ok) { const m = /^(\d+):\d+:\d+$/.exec(String(e.key || '')); if (e.kind === 'scene' && m) maps.add(Number(m[1])); }
    return maps;
}
// seen у места сцены и у каждого места условий — был ли человек там (по номеру карты id; у места без карты — общее событие само по
// себе, бой — поля нет). Под замком «Без спойлеров» окно и игра называют только места с seen
function withSeen(answer, maps) {
    if (!answer) return answer;
    const mark = (w) => (w && Number.isInteger(w.id) ? { ...w, seen: maps.has(w.id) } : w);
    // Не уверен, но с местом: место под замком называем только там, где человек был
    if (!answer.sure) return answer.at ? { ...answer, at: mark(answer.at) } : answer;
    return { ...answer, at: mark(answer.at), need: answer.need.map((n) => ({ ...n, where: asArray(n.where).map(mark) })) };
}

// Одна страница события на карте: где она, чего ждёт и кто это ставит. target — номер команды, с которой начинается сцена
// (первая реплика или картинка; у общего события — его вызов)
function pageAnswer(ix, self, page, pages, target, now, names, extra = []) {
    if (pages && shadowed(pages, self.page)) return null;
    if (target >= 0 && choiceGuarded(asArray(page.list), target)) return null;
    const own = pageNeeds(page.conditions);
    const around = target >= 0 ? branchNeeds(asArray(page.list), target) : [];
    if (!own || !around) return null;
    const need = needsOf(ix, self, [...own, ...around, ...extra], now, names);
    return need && { sure: true, at: { map: ix.mapNames.get(self.map) || null, id: self.map, event: self.name || null, how: HOW[page.trigger] || 'talk' }, need };
}
// Условия пути → строки ответа или null: больше NEED_MAX, или не выполнено, а поставить его некому (плагин, скрипт). Одно и то же
// условие дважды (страница и «Если…» диспетчера) — одной строкой; число «от» дважды — большее («от 1» и «от 18» — «от 18»). Переключатель
// и «включён», и «выключен» — путь не идёт никогда
function needsOf(ix, self, list, now, names) {
    const needs = [];
    for (const n of list) {
        const i = needs.findIndex((x) => x.kind === n.kind && x.id === n.id && !!x.eq === !!n.eq);
        if (i < 0) needs.push(n);
        else if (n.kind === 'var' && !n.eq) { if (n.want > needs[i].want) needs[i] = n; }
        else if (needs[i].want !== n.want && (n.kind === 'sw' || n.kind === 'self')) return null;
        else if (needs[i].want !== n.want) needs.push(n);
    }
    if (needs.length > NEED_MAX) return null;
    const need = [];
    for (const n of needs) {
        const v = valueNow(now, n, self);
        const where = settersOf(ix, n, self);
        // Не выполнено, а поставить его некому (плагин, скрипт) — наверняка не сказать
        if (!where.length && !met(n, v)) return null;
        // id — номер переключателя, переменной, предмета (у своего — буква): подпись читов на языке человека (people.unlockShown) и живое
        // значение в самой игре
        need.push({ kind: n.kind, id: n.id, name: nameOf(ix, n, names), want: n.want, now: v, where: where.slice(0, WHERE_MAX), ...(where.length > WHERE_MAX ? { many: true } : {}), ...(n.eq ? { eq: true } : {}) });
    }
    return need;
}

async function mapEvent(ix, mapId, evId) {
    const map = await ix.read(`Map${String(mapId).padStart(3, '0')}.json`);
    return asArray(map?.events).find((e) => e && e.id === evId) || null;
}

// Имя события, что совпадает с названием сцены галереи, — само название сцены: у альбомов событий плитка и называется именем
// события («Alice garden», «夏祭り(EV)» — так у 30 из 32 ответов одной игры и 25 из 29 у другой). Окно пишет его и
// под «Без спойлеров» — такое имя не отдаём ни у места сцены, ни у тех, кто ставит условие (там бывает чужая сцена): остаётся
// «Событие на карте «…»». Сравниваем без регистра, знаков и номера двойника «(2)»; одно внутри другого — тоже оно, если это не
// меньше трёх букв и половины длинного: «Alice» в «Alice garden», «夏祭り» в «村の夏祭り», а «Сон» в «Персона» — нет
const fold = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/\s*\(\d+\)\s*$/, '').replace(/[^\p{L}\p{N}]+/gu, '');
async function sceneNames(id) {
    const index = await gallery.cached(id).catch(() => null);
    const out = new Set();
    for (const a of asArray(index?.albums)) {
        if (!a || a.kind === 'dialogue' || !eventOfAlbum(a)) continue;
        for (const t of [a.title, keyName(a.key), ...asArray(a.scenes).map((x) => x?.t)]) {
            const f = fold(t);
            if (f) out.add(f);
        }
    }
    return out;
}
const likeScene = (names, name) => {
    const f = fold(name);
    if (!f) return false;
    for (const n of names) {
        const [a, b] = n.length <= f.length ? [n, f] : [f, n];
        if (a === b || (a.length >= 3 && a.length * 2 >= b.length && b.includes(a))) return true;
    }
    return false;
};
// Ответ без имён-названий сцен; места, что после этого слились (два события одной карты), — одним
function withoutScenes(answer, names) {
    if (!answer || !names.size) return answer;
    const drop = (w) => (w.event && likeScene(names, w.event) ? { ...w, event: null } : w);
    if (!answer.sure) return answer.at ? { ...answer, at: drop(answer.at) } : answer;
    const need = answer.need.map((n) => {
        const seen = new Set();
        const where = n.where.map(drop).filter((w) => { const k = `${w.map}\n${w.event}`; return !seen.has(k) && seen.add(k); });
        return { ...n, where };
    });
    return { ...answer, at: drop(answer.at), need };
}

// ev — m<карта>e<событие>[p<страница>] или ce<N>; person — req.person (сейв — его). now — живое состояние из самой игры
// («Что делать дальше?», ask.js): сейв бывает старее. → { sure: true, at, need } | { sure: false }
async function unlock(id, ev, person, now = undefined) {
    const ix = await indexOf(id);
    if (!ix) return unsure();
    const names = await sceneNames(id);
    return withoutScenes(await answerOf(ix, id, ev, person, names, now), names);
}
async function answerOf(ix, id, ev, person, names, live) {
    const now = live !== undefined ? live : await nowOf(id, person).catch(() => null);
    const m = /^m(\d{1,4})e(\d{1,5})(?:p(\d{1,3}))?$/.exec(String(ev || ''));
    if (m) {
        const event = await mapEvent(ix, Number(m[1]), Number(m[2]));
        const pages = asArray(event?.pages);
        // Без страницы (ev из «Пути») — первая страница, что показывает сцену
        const p = m[3] !== undefined ? Number(m[3]) : pages.findIndex((pg) => pg && firstShow(pg.list) >= 0);
        const page = pages[p];
        if (!page) return unsure();
        const self = { map: Number(m[1]), ev: Number(m[2]), page: p, name: eventName(event?.name) };
        return pageAnswer(ix, self, page, pages, firstShow(page.list), now, names)
            || unsureAt(ix, { map: ix.mapNames.get(self.map) || null, id: self.map, event: self.name || null, how: HOW[page.trigger] || 'talk' });
    }
    const c = /^ce(\d{1,5})$/.exec(String(ev || ''));
    const ce = c && ix.ces.get(Number(c[1]));
    if (!ce) return unsure();
    const answers = [];
    // «Если…» вокруг первой реплики внутри самой сцены общего события не берём: это старая дыра всех таких сцен (замер: −193
    // уверенных и +485 условий), отдельный шаг
    for (const r of routesOf(ix, Number(c[1]))) {
        const a = routeAnswer(ix, r, now, names);
        if (a) answers.push(a);
    }
    if (!answers.length) {
        // Понятного пути нет — всё равно карты, где сцену зовут (mapsOfCe, как «Места»)
        const [first, ...rest] = mapsOfCe(ix, Number(c[1]));
        return unsureAt(ix, first === undefined ? null : { map: ix.mapNames.get(first) || null, id: first, event: null }, rest.length > 0);
    }
    // Любой понятный путь открывает сцену: не с людной карты, потом — где осталось меньше невыполненного, меньше условий, короче цепочка
    const left = (a) => a.need.filter((n) => !met(n, n.now)).length;
    return answers.map((a, i) => [a, i]).sort(([a, i], [b, j]) => a.busy - b.busy || left(a) - left(b) || a.need.length - b.need.length || a.up - b.up || i - j)
        .map(([{ up, busy, ...a }]) => a)[0];
}

// Пути к сцене общего события: кто её зовёт (117, reserveCommonEvent) — страница события на карте, бой, — и выше по общим событиям-
// диспетчерам до UP_MAX шагов (петли — нет); «Если…» вокруг вызова в диспетчере — условия пути (extra). Ещё: общее событие на всём
// пути запускается само по своему переключателю; его зовёт применение предмета или навыка (эффект 44). Зовущие со служебных карт
// (utils/serviceMaps.js) и из комнаты по строению (busyMaps) — не путь: комната воспоминаний проигрывает уже увиденное.
// Пути от сейва не зависят — хранятся в разборе (ix.routes): игра спрашивает карты невиденных сцен на каждый запрос подсказок
function routesOf(ix, scene) {
    if (!ix.routes) ix.routes = new Map();
    let out = ix.routes.get(scene);
    if (!out) { out = findRoutes(ix, scene); ix.routes.set(scene, out); }
    return out;
}
function findRoutes(ix, scene) {
    const out = [];
    const walk = (id, extra, chain) => {
        const from = ix.callers.get(id) || [];
        // Общий обработчик боя (его зовут BUSY_MIN и больше отрядов) выше самой сцены: с каким врагом — не скажешь, бой — не путь
        const shared = chain.length > 1 && new Set(from.filter((x) => x.troop).map((x) => x.troop)).size >= BUSY_MIN;
        for (const pl of from) {
            if (out.length >= ROUTES_MAX) return;
            if (pl.map) { if (!ix.service.has(pl.map) && !ix.replay?.has(pl.map)) out.push({ kind: 'map', place: pl, extra, chain }); continue; }
            if (pl.troop) { if (!shared) out.push({ kind: 'troop', place: pl, extra, chain }); continue; }
            if (!pl.ce || chain.includes(pl.ce) || chain.length > UP_MAX) continue;
            const list = ix.ceLists.get(pl.ce) || [];
            const around = branchNeeds(list, pl.at);
            if (around && !choiceGuarded(list, pl.at)) walk(pl.ce, [...extra, ...around], [...chain, pl.ce]);
        }
        const c = ix.ces.get(id);
        if (c && (c.trigger === 1 || c.trigger === 2) && c.switchId && out.length < ROUTES_MAX) out.push({ kind: 'auto', ce: id, extra, chain });
        for (const e of ix.effects.get(id) || []) {
            if (e.kind === 'item' && (ix.useHub?.has(id) || ix.replayUse?.has(`item:${e.id}`))) continue;
            if (out.length < ROUTES_MAX) out.push({ kind: e.kind, use: e, extra, chain });
        }
    };
    walk(scene, [], [scene]);
    return out;
}

// Ответ одного пути или null. up — сколько общих событий между сценой и началом пути (для выбора)
function routeAnswer(ix, r, now, names) {
    const up = r.chain.length - 1;
    const done = (at, need) => need && { sure: true, at, need, up, busy: 0 };
    if (r.kind === 'map') {
        const pages = ix.pagesOf.get(`${r.place.map},${r.place.ev}`) || [];
        const page = pages[r.place.page];
        const a = page && pageAnswer(ix, { map: r.place.map, ev: r.place.ev, page: r.place.page, name: r.place.name, scene: r.chain }, page, pages, r.place.at, now, names, r.extra);
        return a ? { ...a, up, busy: ix.busy?.has(r.place.map) ? 1 : 0 } : null;
    }
    // Свой переключатель вне события на карте — не про что
    if (r.extra.some((n) => n.kind === 'self')) return null;
    const self = { ce: r.chain[r.chain.length - 1], scene: r.chain };
    if (r.kind === 'auto') {
        const c = ix.ces.get(r.ce);
        return done({ map: null, event: c?.name || null, how: 'auto' }, needsOf(ix, self, [{ kind: 'sw', id: c.switchId, want: true }, ...r.extra], now, names));
    }
    if (r.kind === 'item') {
        // Применить предмет (никогда — не путь); он в сумке или его где-то дают (126, магазин)
        if (r.use.occasion === 3) return null;
        return done({ map: null, event: r.use.name || null, how: 'item' }, needsOf(ix, self, [{ kind: 'item', id: r.use.id, want: 1 }, ...r.extra], now, names));
    }
    if (r.kind === 'skill') {
        // Навык врага — бой с отрядом, где он есть; навык героя — не разбираем (кто и когда его учит — классы, снаряжение, плагины)
        const troops = [...(ix.enemySkill.get(r.use.id) || [])].flatMap((e) => [...(ix.troopsOf.get(e) || [])]);
        for (const t of [...new Set(troops)]) {
            const a = battleAt(ix, t);
            if (a) return withBusy(ix, done(a, needsOf(ix, self, r.extra, now, names)));
        }
        return null;
    }
    if (r.kind === 'troop') {
        const page = (ix.troopPages.get(r.place.troop) || [])[r.place.page];
        if (!page) return null;
        const at = battleAt(ix, r.place.troop);
        const around = branchNeeds(asArray(page.list), r.place.at);
        if (!at || !around || choiceGuarded(asArray(page.list), r.place.at)) return null;
        // Условие страницы боя: переключатель — условие; ход, здоровье — идут сами в бою
        const own = page.conditions?.switchValid ? [{ kind: 'sw', id: page.conditions.switchId, want: true }] : [];
        return withBusy(ix, done(at, needsOf(ix, { troop: r.place.troop, scene: r.chain }, [...own, ...around, ...r.extra], now, names)));
    }
    return null;
}
// Бой на людной карте — тоже последним (как путь с неё)
const withBusy = (ix, a) => (a && ix.busy?.has(a.at.id) ? { ...a, busy: 1 } : a);
// Где бой с отрядом: не служебная карта, где он встречается сам (случайные встречи), иначе — где его начинает событие, не с людной
// карты (комната воспоминаний заново начинает бои сцен: Juniper Hollow «Flashback Room»). Нигде — null (бой из плагина)
function battleAt(ix, troop) {
    const rank = (x) => (x.enc ? 0 : ix.busy?.has(x.map) ? 2 : 1);
    const m = (ix.meet.get(troop) || []).filter((x) => !ix.service.has(x.map) && !ix.replay?.has(x.map)).sort((a, b) => rank(a) - rank(b))[0];
    return m ? { map: ix.mapNames.get(m.map) || null, id: m.map, event: ix.troops.get(troop) || null, how: 'battle' } : null;
}

// ---- Для игры (gameHints.state) ----------------------------------------------------------------------------------
// Событие альбома без страницы (как frontend/src/foundScenes.js): ev или часть ключа ролика scenes/<id>/…
// Имя события карты для окна: «EV016» (имя по умолчанию в редакторе), номер и пробел человеку ничего не говорят — тогда без
// имени, «Событие на карте «…»» (бывало: «Событие « »», «Событие «EV002»», «Событие «1»»)
function eventName(v) {
    const t = String(v || '').trim();
    return !t || /^(?:EV)?\d+$/i.test(t) ? '' : t;
}
const eventOfAlbum = (a) => {
    const id = a.ev || (/^scenes\/([^/]+)\//.exec(a.key || '') || [])[1] || '';
    return /^(?:m\d+e\d+(?:p\d+)?|ce\d+)$/.test(id) ? id.replace(/p\d+$/, '') : '';
};
// Событие строки списка сцен (номер n в a.scenes): у гостя альбома — своё (g.ev), и у первой строки, если она гость; у своей сцены альбома —
// событие альбома. У другого хода сцены и у оглавления прежней сборки гость своего события не знает — ''
const eventOfScene = (a, n) => eventOfAlbum({ ev: asArray(a.scenes)[n]?.ev }) || (n > 0 && asArray(a.scenes).length > 1 ? '' : eventOfAlbum(a));
const eventsOfAlbum = (a) => new Set([eventOfAlbum(a), ...asArray(a.scenes).map((_, n) => eventOfScene(a, n))].filter(Boolean));
const eventOfKey = (key) => {
    const m = /^(\d+):(\d+):\d+$/.exec(String(key || ''));
    if (m) return `m${m[1]}e${m[2]}`;
    const ce = /^ce:(\d+)$/.exec(String(key || ''));
    return ce ? `ce${ce[1]}` : '';
};
// Сцены, что человек встретил сам («Путь»; после «Открыть все сцены» — не в счёт)
const foundOf = (entries) => new Set(asArray(entries).filter((e) => e && e.kind === 'scene' && !e.cheat).map((e) => eventOfKey(e.key)).filter(Boolean));

// Общие события со своей сценой галереи — и карты, где есть сцена, которую человек ещё не видел. Галерея не собрана — пусто
async function sceneMaps(id, entries) {
    const index = await gallery.cached(id).catch(() => null);
    if (!index || !Array.isArray(index.albums)) return { sceneCes: [], unseenMaps: [] };
    const found = foundOf(entries);
    const ces = new Set();
    const maps = new Set();
    const unseenCes = new Set();
    for (const a of index.albums) {
        if (!a || a.kind === 'dialogue') continue;
        for (const ev of eventsOfAlbum(a)) {
            const ce = /^ce(\d+)$/.exec(ev);
            // Сцена для значков выбора — любой альбом события; ненайденная — только плитка «Сцен» (как «Найдено в игре»)
            if (ce) ces.add(Number(ce[1]));
            if (!a.script || found.has(ev)) continue;
            if (ce) unseenCes.add(Number(ce[1]));
            else maps.add(Number(/^m(\d+)/.exec(ev)[1]));
        }
    }
    // Сцена в общем событии — на картах понятных путей к ней (sceneMapsOf, как в unlock)
    if (unseenCes.size) {
        const ix = await indexOf(id).catch(() => null);
        let k = 0;
        for (const ce of ix ? unseenCes : []) {
            for (const n of mapsOfCe(ix, ce)) maps.add(n);
            // Первый раз — разбор путей всех сцен: отдаём ход запросам, как sceneMapsOf
            if (++k % 32 === 0) await new Promise((done) => setImmediate(done));
        }
    }
    return { sceneCes: [...ces].sort((a, b) => a - b), unseenMaps: [...maps].sort((a, b) => a - b) };
}

// Сколько сцен галереи со своим событием и сколько из них человек уже встретил («Ещё не видели»). Только числа: названия
// и картинки спойлерят. Галерея не собрана — null
async function sceneCounts(id, entries) {
    const index = await gallery.cached(id).catch(() => null);
    if (!index || !Array.isArray(index.albums)) return null;
    const found = foundOf(entries);
    const all = new Set();
    for (const a of index.albums) {
        if (!a || a.kind === 'dialogue' || !a.script) continue;
        for (const ev of eventsOfAlbum(a)) all.add(ev);
    }
    return all.size ? { total: all.size, found: [...all].filter((ev) => found.has(ev)).length } : null;
}

// Карты понятных путей к сцене общего события: страница события на карте и место боя. Одно правило у «Как открыть», «Мест» «Кто есть
// кто» (people.view), перевода мест (peopleTl) и карт с невиденными сценами у игры: иначе «Места» сказали бы «сцена в комнате
// воспоминаний», а «Как открыть» — другое место. Понятен — как ответ без сейва (условия разобраны, у каждого есть кто ставит); людные
// карты — только если других нет (в ответе они последние). Понятного пути нет — карты страниц, что зовут сцену, если их одна-две (как
// до разбора путей): условие под плагином не делает спальню, где сцена идёт, «не местом»; зовут с многих — общий обработчик, места
// не назвать. От сейва не зависит — хранится в разборе (ix.ceMaps)
const LOOSE_MAX = 2;
const MAPS_MAX = 4;
function mapsOfCe(ix, ce) {
    if (!ix.ceMaps) ix.ceMaps = new Map();
    let out = ix.ceMaps.get(ce);
    if (out) return out;
    const quiet = [];
    const busy = [];
    const loose = new Set();
    for (const r of routesOf(ix, ce)) {
        const a = routeAnswer(ix, r, null, null);
        if (a && Number.isInteger(a.at?.id)) (a.busy ? busy : quiet).push(a.at.id);
        else if (r.kind === 'map') loose.add(r.place.map);
    }
    const free = [...loose].filter((m) => !ix.busy?.has(m));
    const guess = loose.size <= LOOSE_MAX ? (free.length ? free : [...loose]) : [];
    out = [...new Set(quiet.length ? quiet : busy.length ? busy : guess)].sort((a, b) => a - b);
    // Больше MAPS_MAX карт — общий обработчик (поражение в любом бою, сцена с любой двери): «Места» и «Сцена рядом» на каждой — шум
    if (out.length > MAPS_MAX) out = [];
    ix.ceMaps.set(ce, out);
    return out;
}
// Общие события сцен галереи → [номера карт] (mapsOfCe). Разбор игры — чтение всех карт: wait: false не ждёт его (не собран — null,
// сборка идёт фоном), как золотая точка (people.readyOf)
async function sceneMapsOf(id, { wait = true } = {}) {
    if (!wait && !(await isReady(id))) { indexOf(id).catch(() => null); return null; }
    const ix = await indexOf(id).catch(() => null);
    if (!ix) return wait ? new Map() : null;
    const index = await gallery.cached(id).catch(() => null);
    const out = new Map();
    for (const a of asArray(index?.albums)) {
        if (!a || a.kind === 'dialogue') continue;
        // С гостями: их сцены тоже встают на карты («Места», people.view)
        for (const ev of eventsOfAlbum(a)) {
            const c = /^ce(\d+)$/.exec(ev);
            if (!c || out.has(Number(c[1]))) continue;
            out.set(Number(c[1]), mapsOfCe(ix, Number(c[1])));
            // Первый раз — разбор путей всех сцен: отдаём ход запросам
            if (out.size % 32 === 0) await new Promise((done) => setImmediate(done));
        }
    }
    return out;
}

const forget = (id) => memo.delete(id);

module.exports = { routesOf, sceneMapsOf, unlock, sceneMaps, sceneCounts, eventOfAlbum, eventOfScene, eventsOfAlbum, eventOfKey, eventName, foundOf, branchNeeds, pageNeeds, forget, indexOf, isReady, isOpen, seenMaps, withSeen, likeScene, fold, sceneNames, nowOf, dataOf };
