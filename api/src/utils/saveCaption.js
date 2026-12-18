const fsp = require('fs').promises;
const path = require('path');
const { GAMES_DIR } = require('../config/index.js');
const dbService = require('../db/database.js');
const { redisClient } = require('./cache.js');
const { findDataDir } = require('./gamelang.js');
const { parseSave, isRgssRaw, rgssSaveTime, placeName, topOf } = require('./saveprogress.js');
const { VERSION_RE } = require('./savestore.js');
const { displayText } = require('./gametext.js');
const { eventOfKey } = require('../services/sceneUnlock.js');
const { uiWords } = require('./uiWords.js');
const { knownWords } = require('./heroineStats.js');

// Подпись слота сейва в списках (окно «Продолжить с…», «История сейвов»): где сохранились, сколько наиграно, у кого в отряде самый
// высокий уровень и какой, деньги, сколько сцен найдено к этому сейву. Всё — из самого сейва, данных игры и «Пути», по правилам: ни
// нейросети, ни служб перевода. Папку игры и сейвы только читаем

const CJK = /[\u3040-\u30ff\u3400-\u9fff]/;
const MAX_PLAYTIME = 10000 * 3600;

// MV пишет массив с циклами как { "@a": […] } (JsonEx), MZ — обычным массивом
const arr = (v) => (Array.isArray(v) ? v : Array.isArray(v?.['@a']) ? v['@a'] : []);
// Имя героя и знак денег — без кодов цвета и значков окна («\C[2]Алиса\C[0]»)
const clean = (s, max) => String(s || '').replace(/\\[A-Za-z_]+\[[^\]]*\]/g, '').replace(/\\[{}!.|^<>$]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

// Что сейв знает о себе. Уровень — самый высокий в отряде, с именем того, у кого он (leader), — как «Моя игра» (saveprogress.topOf);
// отряда нет — самый высокий у героев, без имени
function factsFrom(save) {
    const top = topOf(save);
    const gold = Number(save?.party?._gold);
    const playtime = Math.round(Number(save?.system?._framesOnSave) / 60);
    return {
        playtime: Number.isFinite(playtime) && playtime > 0 ? Math.min(playtime, MAX_PLAYTIME) : 0,
        mapId: Number(save?.map?._mapId) || null,
        leader: top.name,
        level: top.level,
        gold: Number.isFinite(gold) ? gold : null,
        // Прохождение сейва ($gameSystem._rpgLine); у сейва до Mimikin его нет — «Раньше»
        line: typeof save?.system?._rpgLine === 'string' ? save.system._rpgLine : '',
    };
}

// Имя файла движка у сейва XP / VX / VX Ace: слот лежит как «Save1.rxdata.json», его прежняя версия — в папке слота
// («.history/<игра>/Save1.rxdata/<время>-saved.json»). Нужно для числа кадров в секунде (XP — 40)
const rgssKeyOf = (file) => {
    const name = path.basename(file);
    const raw = VERSION_RE.test(name) ? path.basename(path.dirname(file)) : name.replace(/\.json$/i, '');
    try { return decodeURIComponent(raw); } catch { return raw; }
};

// Сейв XP / VX / VX Ace: из него — только время игры, остального в виде MV там нет. Без времени — без подписи
function rgssFacts(raw, file) {
    const playtime = rgssSaveTime(raw, rgssKeyOf(file));
    return playtime === null ? null : { playtime, mapId: null, leader: '', level: null, gold: null, line: '' };
}

// Разбор сейва — десятки миллисекунд, а списки открывают снова и снова: помним по файлу, размеру и времени. Новая запись слота —
// другой размер или время, разбор заново
const FACTS_MAX = 2000;
const facts = new Map();
async function factsOf(file, size, at) {
    const key = `${file}\n${size}\n${at}`;
    if (facts.has(key)) return facts.get(key);
    let out = null;
    try {
        const raw = await fsp.readFile(file, 'utf8');
        out = isRgssRaw(raw) ? rgssFacts(raw, file) : factsFrom(parseSave(raw));
    } catch (e) {
        // Чужой формат или битый слот — сейв есть, подписи нет
    }
    if (facts.size >= FACTS_MAX) facts.delete(facts.keys().next().value);
    facts.set(key, out);
    return out;
}

// Кусок файла данных игры (имя карты, знак денег), пока файл тот же: карта весит мегабайты, а нужна одна строка
const PARTS_MAX = 500;
const parts = new Map();
async function jsonPart(file, pick) {
    const st = await fsp.stat(file).catch(() => null);
    if (!st || !st.isFile() || st.size > 40 * 1024 * 1024) return null;
    const sig = `${st.size}\n${st.mtimeMs}`;
    const hit = parts.get(file);
    if (hit && hit.sig === sig) return hit.value;
    let value = null;
    try { value = pick(JSON.parse((await fsp.readFile(file, 'utf8')).replace(/^\uFEFF/, ''))); } catch (e) { value = null; }
    if (parts.size >= PARTS_MAX) parts.delete(parts.keys().next().value);
    parts.set(file, { sig, value });
    return value;
}

// Имя места, как в файле игры (ключ перевода): то, что игра пишет при входе на карту (displayName), иначе имя карты в редакторе.
// «MAP001» и пустое — не место (placeName), тогда ''
async function rawPlace(dataDir, mapId) {
    const shown = await jsonPart(path.join(dataDir, `Map${String(mapId).padStart(3, '0')}.json`), (m) => String(m?.displayName || ''));
    if (placeName(shown)) return shown;
    const infos = await jsonPart(path.join(dataDir, 'MapInfos.json'), (list) => Object.fromEntries(arr(list).filter((m) => m && m.id > 0).map((m) => [m.id, String(m.name || '')])));
    const name = infos?.[mapId] || '';
    return placeName(name) ? name : '';
}

// Перевод игры включён — строки так, как их показывает игра: из таблицы переводов на её язык. Разбор всей игры ради пары
// названий не запускаем: имя карты, героя и знак денег — короткие строки, у них своя запись в таблице
async function shownOf(gameId, strings, db) {
    const out = new Map();
    const list = [...new Set(strings.filter(Boolean))];
    if (!list.length) return out;
    try {
        const lang = (await db().get('SELECT lang FROM game_translation WHERE id = ?', [gameId]))?.lang;
        if (!lang) return out;
        const rows = await db().all(
            `SELECT src, text FROM translations WHERE lang = ? AND origin != 'failed' AND text != '' AND src IN (${list.map(() => '?').join(',')})`,
            [lang, ...list],
        );
        for (const r of rows) out.set(r.src, displayText(r.text));
    } catch (e) {
        // Нет таблиц (старая база) или база занята — без перевода
    }
    return out;
}

// Японское имя места без перевода игры — английское, если «Где вы остановились» его уже узнавало (saveprogress, placeInEnglish).
// Только из кэша: сами не переводим. Redis не ответил быстро — без него
async function cachedEnglish(name) {
    if (!CJK.test(name)) return null;
    let timer;
    try {
        return await Promise.race([redisClient.get(`place:en:${name}`), new Promise((done) => { timer = setTimeout(() => done(null), 300); })]);
    } catch (e) {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

// Номер прохождения сейва (0 — «Раньше»): по таблице «Пути» (journal.runs). Номера нет в таблице — как его рассудит сервер при
// загрузке (journal.js, П12): сейв позже минуты игры — «Раньше», раньше — своё прохождение без номера
const LEGACY = 'legacy';
const NEW_RUN_PLAYTIME = 60;
function runOf(runs, line, playtime) {
    const id = line || LEGACY;
    if (runs.has(id)) return runs.get(id);
    return playtime > NEW_RUN_PLAYTIME ? 0 : undefined;
}

// Сколько сцен человек нашёл к сейву: сцены «Пути» (utils/journal.js; после «Открыть все сцены» — не в счёт), что были до записи
// сейва и по часам, и по времени игры: сейв, сделанный после перемотки на старый, не знает сцен, найденных дальше по игре. Считаем
// только сцены прохождения самого сейва: у сейва второго прохождения на два часа сцены первого до двух часов не в счёт.
// Сцен в «Пути» нет — прогресс не известен (null)
function scenesCounter(entries, runs = null) {
    const scenes = arr(entries).filter((e) => e && e.kind === 'scene' && !e.cheat && eventOfKey(e.key));
    if (!scenes.length) return null;
    return (at, playtime, line = '') => {
        const found = new Set();
        const mine = runs ? runOf(runs, line, playtime) : undefined;
        for (const e of scenes) {
            if (!(e.at <= at)) continue;
            if (playtime > 0 && e.playtime > playtime) continue;
            if (runs && runOf(runs, e.line, 0) !== mine) continue;
            found.add(eventOfKey(e.key));
        }
        return found.size;
    };
}

// Имена героев, как их пишет «Кто есть кто» на языке человека (people.shownNames) — только из готового прохода по игре и не дольше
// NAMES_MS: список сейвов разбора игры не ждёт
const NAMES_MS = 1500;
const peopleNames = (id, lang) => require('../services/people.js').shownNames(id, lang, { cached: true });
async function namesWithin(namesOf, id, lang) {
    let timer;
    const got = await Promise.race([Promise.resolve().then(() => namesOf(id, lang)).catch(() => null), new Promise((done) => { timer = setTimeout(() => done(null), NAMES_MS); })]);
    clearTimeout(timer);
    return got instanceof Map ? got : new Map();
}

// Подписи сейвов одной игры: items — [{ file, size, at }] → [{ playtime, mapId, map, leader, level, gold, currency, scenes? } | null]
// в том же порядке. entries — «Путь» того, чьи это сейвы; lang — язык человека: имя героя без перевода игры — как в «Кто есть кто»
async function captionsOf(gameId, items, { entries = [], runs = null, lang = '', gamesDir = GAMES_DIR, db = () => dbService.get(), namesOf = peopleNames } = {}) {
    // По нескольку за раз: у слота до 30 версий, сейв большой игры — мегабайты, все разом заняли бы память
    const list = [];
    for (let i = 0; i < items.length; i += 8) list.push(...await Promise.all(items.slice(i, i + 8).map((x) => factsOf(x.file, x.size, x.at))));
    const dataDir = await findDataDir(path.join(gamesDir, path.basename(gameId))).catch(() => null);
    const places = new Map();
    let currency = '';
    if (dataDir) {
        for (const f of list) if (f?.mapId && !places.has(f.mapId)) places.set(f.mapId, await rawPlace(dataDir, f.mapId));
        currency = await jsonPart(path.join(dataDir, 'System.json'), (s) => String(s?.currencyUnit || '')) || '';
    }
    // Имя героя в таблице перевода бывает и с кодами окна, и без них — ищем оба
    const names = list.flatMap((f) => (f?.leader ? [f.leader, clean(f.leader, 200)] : []));
    const shown = await shownOf(gameId, [...places.values(), ...names, currency], db);
    const tr = (s) => shown.get(s) ?? shown.get(clean(s, 200)) ?? s;
    // Игра своего перевода героя не знает — имя из «Кто есть кто»: подпись слота и окно игры пишут его одинаково
    const known = (s) => shown.has(s) || shown.has(clean(s, 200));
    const people = lang && list.some((f) => f?.leader && !known(f.leader)) ? await namesWithin(namesOf, gameId, lang) : new Map();
    const heroOf = (s) => (known(s) ? tr(s) : people.get(clean(s, 200)) || people.get(s) || s);
    // Игра своего перевода места не знает — на языке человека из переводов других игр и наборов слов (utils/uiWords.js), потом
    // английская догадка «Где вы остановились»
    const untranslated = [...places.values()].filter((raw) => raw && !shown.has(raw)).map((raw) => placeName(raw));
    const words = lang && untranslated.length ? await uiWords(gameId, untranslated, { db, known: knownWords, partial: false }).catch(() => new Map()) : new Map();
    const placeOf = new Map();
    for (const [id, raw] of places) {
        const own = raw && placeName(tr(raw));
        placeOf.set(id, own && !shown.has(raw) ? (placeName(words.get(own)?.[lang]) || placeName(await cachedEnglish(own)) || own) : own || '');
    }
    const count = scenesCounter(entries, runs);
    return list.map((f, i) => {
        if (!f) return null;
        const out = {
            playtime: f.playtime,
            mapId: f.mapId,
            map: placeOf.get(f.mapId) || '',
            leader: clean(heroOf(f.leader), 40),
            level: f.level,
            gold: f.gold,
            // «Ｇ» и «￥» японских игр — обычной шириной
            currency: clean(tr(currency), 12).normalize('NFKC'),
        };
        if (count) out.scenes = count(items[i].at, f.playtime, f.line);
        const run = runs ? runOf(runs, f.line, f.playtime) : undefined;
        if (run !== undefined) out.run = run;
        return out;
    });
}

module.exports = { captionsOf };
