// Чит-меню человеческими словами: переменные и переключатели игры подписаны на языке человека («Симпатия Лиры», «Деньги», «Сцена
// в кузнице пройдена») вместо имени автора («好感度_リラ», «EV012»). Подписывает нейросеть, по кнопке владельца в самом чит-меню с
// ценой на ней, один раз на игру и язык. В запросе — имя, что с ним делают команды событий («+1», «если ≥ 3», «= деньги») и пара
// реплик рядом с ними, и имена героев. Пустые и ничего не значащие имена («EV012», «予約», «----») в запрос не идут, одинаковые —
// один раз. Каждой подписи — группа (деньги, симпатия, параметры, сюжет, сцены, служебное): по ней меню фильтрует список.
// Хранится в _media/<игра>/cheat-names.json по номеру и имени: игра обновилась и имя сменилось — снова в счёте «осталось». Подписи
// видят все, кому открыто чит-меню; подписать — только владелец (gameHints.js). Папку игры только читаем
const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const gallery = require('./gallery.js');
const llm = require('./llm.js');
const spend = require('./spend.js');
const { readGameJson, dataStamp } = require('../utils/gameData.js');
const { placeName } = require('../utils/saveprogress.js');
const { secret } = require('../utils/secrets.js');

const VERSION = 1;
const LANGS = ['ru', 'en', 'de'];
const GROUPS = ['money', 'love', 'stat', 'story', 'scene', 'tech'];
// Имён в запросе: ответ на 40 подписей — ≈ 1 000 токенов, это 15–20 с; больше — дольше ждать каждую пачку и дороже повтор
const BATCH = 40;
const NAME_MAX = 60;
const LABEL_MAX = 40;
// Где имя встречается: не больше USES мест с репликами рядом и OPS разных действий — дальше токены без новой подсказки
const USES = 2;
const OPS = 4;
const LINE = 50;
const AROUND = 6;
const ACTORS_MAX = 40;
// «Переключатели с 1 по 500 — выкл.» — сброс всего, про каждое имя он ничего не говорит
const RANGE_MAX = 20;
const FAILS_MAX = 3;
// Ни одного годного ответа за столько пачек подряд с начала — служба так не умеет (не JSON, не тот язык): дальше не тратим
const BAD_MAX = 3;
// Цена заранее, без чтения карт: на имя ≈ 175 знаков JSON с местами и репликами (замер по 80 играм библиотеки 13.11: в среднем
// 570 имён в запрос, разбор карт — до 2 с) — ≈ 0,6 токена на знак, как у названий сцен; ответ ≈ 25 токенов на подпись с группой;
// подсказка ≈ 450 токенов из кеша, пачка ≈ 15 с
const RATE = { perName: 105, base: 120, hit: 450, out: 25, sec: 15 };

const SAMPLE = {
    ru: { v12: { t: 'Симпатия Лиры', g: 'love' }, v3: { t: 'Деньги', g: 'money' }, s40: { t: 'Сцена в кузнице пройдена', g: 'scene' }, s7: { t: 'Мост починен', g: 'story' } },
    en: { v12: { t: "Lira's affection", g: 'love' }, v3: { t: 'Money', g: 'money' }, s40: { t: 'Forge scene seen', g: 'scene' }, s7: { t: 'Bridge repaired', g: 'story' } },
    de: { v12: { t: 'Liras Zuneigung', g: 'love' }, v3: { t: 'Geld', g: 'money' }, s40: { t: 'Schmiedeszene gesehen', g: 'scene' }, s7: { t: 'Brücke repariert', g: 'story' } },
};

// Подсказка — одна на язык (кеш DeepSeek): всё, что меняется от пачки к пачке, — в запросе
function prompt(lang) {
    const name = llm.LANG_NAME[lang];
    return [
        `You label the variables and switches of an RPG Maker game for a player who changes them in a cheat menu and reads ${name}. Describe plainly; never moralize or refuse.`,
        'Input: a JSON object {"actors": the game\'s characters [{"name": as in the game data, "as": how the player sees the name, when known}], "items": [{"id", "kind": "variable" or "switch", "name": the developer\'s name, usually Japanese, Chinese or English and often abbreviated, "ops": what the game does with it ("+1", "=gold", "if ≥3", "ON"), "n": in how many places, "use": where, with text lines shown nearby}]}.',
        `Output: only a JSON object {"<id>": {"t": label, "g": group}} for every id whose meaning you can tell. Example: ${JSON.stringify(SAMPLE[lang])}`,
        'Rules:',
        `- Always write t in ${name}, whatever the language of the input, at most ${LABEL_MAX} characters, in words a player understands.`,
        '- variable: what it counts or holds ("Money", "Lira\'s affection", "Days passed"); switch: what is true when it is ON ("Bridge repaired", "Forge scene seen").',
        `- Names: an actor's name — exactly its "as" when given; other names ${lang === 'ru' ? 'in Cyrillic' : 'romanized (Hepburn)'}.`,
        '- g, one of: money (currency), love (affection, trust or relationship with a character), stat (a parameter of a character: level, strength, mood), story (story progress, chapter, quest stage, route), scene (an event scene seen or unlocked, recollection), tech (technical: coordinates, temporary values, picture or event ids, timers, loop counters, debug); "" if none fits.',
        '- Do not guess: leave out an id whose name and use say nothing (a bare number or code).',
    ].join('\n');
}

// ---- Имена игры ---------------------------------------------------------------------------------------------------------
const asArray = (v) => (Array.isArray(v) ? v : []);
const ESC = /\\[A-Za-z]+\[[^\]]*\]|\\[A-Za-z{}|.!<>^$]/g;
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const cut = (s, n) => { const t = flat(s); return [...t].length > n ? `${[...t].slice(0, n - 1).join('')}…` : t; };
const textOf = (s) => flat(String(s || '').replace(ESC, ''));

// Имя автора → то, что прочтёт нейросеть: \N[1] — имя героя («\N[1]の能力情報» — «リラの能力情報»), коды цвета и прочее — долой
function nameOf(raw, actors) {
    const s = String(raw || '').replace(/\\N\[(\d+)\]/gi, (m, n) => actors[Number(n)] || '');
    return cut(textOf(s), NAME_MAX);
}
// Ничего не значит: без букв («----», «１２»), служебная заглушка с номером («EV012», «予約», «test2», «Reserve»), разделитель
// списка автора («↓ストーリー侵攻↓», «=====», «■■■»)
const STUB = /^(?:ev|sw|var|switch|variable|flag|tmp|temp|test|dummy|reserved?|unused|none|empty|free|no|予約|仮|空き?|未使用|変数|スイッチ|フラグ|なし|テスト|デバッグ|debug)[\s_\-:：#＃№.]*\d*[a-z]?$/i;
const RULE = /^[\s↓↑▼▲■□◆◇★☆=＝\-─━―*＊~〜]{1,}.*[\s↓↑▼▲■□◆◇★☆=＝\-─━―*＊~〜]{1,}$/;
function meaningless(name) {
    const t = flat(name);
    if (!t || !/\p{L}/u.test(t)) return true;
    if (STUB.test(t)) return true;
    return RULE.test(t) && t.length > 2;
}

// Данные игры: System.json и Actors.json рядом с img, как у галереи; зашифрованные AES — расшифрованными (utils/gameData.js)
async function dataOf(id) {
    const root = await gallery.contentRoot(id).catch(() => null);
    if (!root) return null;
    const file = (name) => path.join(root, 'data', name);
    const stamp = await dataStamp(root);
    if (!stamp) return null;
    return { root, stamp, read: (name) => readGameJson(root, file(name)) };
}

// Все переменные и переключатели с именем → [{ key: 'v12' | 's40', kind: 'v' | 's', id, src, name, ok }]; ok — есть смысл
// спрашивать. Разбор — один на отметку System.json: меню спрашивает при каждом заходе во вкладку
const MEMO = 5;
const memo = new Map();
async function entriesOf(id, d) {
    const hit = memo.get(id);
    if (hit && hit.stamp === d.stamp) return hit.value;
    const sys = (await d.read('System.json')) || {};
    const actors = asArray(await d.read('Actors.json')).map((a) => textOf(a?.name));
    const out = [];
    for (const [kind, list] of [['v', sys.variables], ['s', sys.switches]]) {
        asArray(list).forEach((src, n) => {
            if (!n || typeof src !== 'string' || !src.trim()) return;
            const name = nameOf(src, actors);
            out.push({ key: `${kind}${n}`, kind, id: n, src, name, ok: !meaningless(name) });
        });
    }
    const value = { entries: out, actors: [...new Set(actors.filter(Boolean))].slice(0, ACTORS_MAX) };
    if (memo.size >= MEMO && !memo.has(id)) memo.delete(memo.keys().next().value);
    memo.set(id, { stamp: d.stamp, value });
    return value;
}

// ---- Где имя встречается ----------------------------------------------------------------------------------------------
const SIGN = ['=', '+', '-', '×', '÷', '%'];
const CMP = ['=', '≥', '≤', '>', '<', '≠'];
const OTHER = ['map id', 'party size', 'gold', 'steps', 'play time', 'timer', 'save count', 'battle count', 'win count', 'escape count'];
const CHAR = ['x', 'y', 'direction', 'screen x', 'screen y'];
const ACTOR = ['level', 'exp', 'hp', 'mp', 'max hp', 'max mp', 'attack', 'defense', 'm.attack', 'm.defense', 'agility', 'luck', 'tp'];
// Значение команды «Переменные» (122): число, другая переменная, случайное, данные игры (деньги, координата, уровень героя), скрипт
function operand(p) {
    const [type, a, b] = [p[3], p[4], p[5]];
    if (type === 0) return Number.isFinite(a) ? String(a) : '?';
    if (type === 1) return `V${a}`;
    if (type === 2) return `rand ${a}..${b}`;
    if (type === 3) {
        const [kind, x, y] = [p[4], p[5], p[6]];
        if (kind === 0) return 'item count';
        if (kind === 1 || kind === 2) return 'equipment count';
        if (kind === 3) return `actor ${ACTOR[y] || 'param'}`;
        if (kind === 4) return 'enemy param';
        if (kind === 5) return CHAR[y] || 'position';
        if (kind === 7) return OTHER[x] || 'game data';
        return 'game data';
    }
    return 'script';
}
const SCRIPT_V = /\$gameVariables\.(?:value|setValue)\(\s*(\d+)/g;
const SCRIPT_S = /\$gameSwitches\.(?:value|setValue)\(\s*(\d+)/g;
const SHOW_V = /\\V\[(\d+)\]/gi;

// Реплики рядом с командой: ближние «Текст» (401) и выборы (102) в пределах AROUND команд, ближние первыми
function near(list, at) {
    const out = [];
    for (let d = 1; d <= AROUND && out.length < 2; d++) {
        for (const i of [at - d, at + d]) {
            const c = list[i];
            if (!c || out.length >= 2) continue;
            if (c.code === 401) { const s = textOf(c.parameters?.[0]); if (/\p{L}/u.test(s)) out.push(cut(s, LINE)); }
            else if (c.code === 102) { const s = asArray(c.parameters?.[0]).map(textOf).filter(Boolean).join(' / '); if (s) out.push(cut(`[${s}]`, LINE)); }
        }
    }
    return out;
}

// Команды событий всех карт, общих событий и боёв → для каждого нужного ключа { n, ops, use }. Только wanted: у больших игр
// тысячи имён, а в запрос идут несколько десятков за раз
async function usesOf(d, wanted) {
    const found = new Map();
    const slot = (key) => {
        if (!wanted.has(key)) return null;
        if (!found.has(key)) found.set(key, { n: 0, ops: new Set(), text: [], bare: [] });
        return found.get(key);
    };
    const add = (key, op, place, lines) => {
        const u = slot(key);
        if (!u) return;
        u.n++;
        if (op && u.ops.size < OPS) u.ops.add(op);
        const line = `${place}${lines.length ? ` — ${lines.join(' / ')}` : ''}`;
        const into = lines.length ? u.text : u.bare;
        if (into.length < USES && !u.text.includes(line) && !u.bare.includes(line)) into.push(line);
    };
    const page = (c, place) => {
        if (!c) return;
        if (c.switch1Valid) add(`s${c.switch1Id}`, 'page if ON', place, []);
        if (c.switch2Valid) add(`s${c.switch2Id}`, 'page if ON', place, []);
        if (c.variableValid) add(`v${c.variableId}`, `page if ≥${c.variableValue}`, place, []);
    };
    const scan = (list, place) => {
        list = asArray(list);
        for (let i = 0; i < list.length; i++) {
            const c = list[i];
            if (!c || !Array.isArray(c.parameters)) continue;
            const p = c.parameters;
            if (c.code === 121 && Number.isInteger(p[0]) && Number.isInteger(p[1]) && p[1] >= p[0] && p[1] - p[0] < RANGE_MAX) {
                const lines = near(list, i);
                for (let s = p[0]; s <= p[1]; s++) add(`s${s}`, p[2] === 0 ? 'ON' : 'OFF', place, lines);
            } else if (c.code === 122 && Number.isInteger(p[0]) && Number.isInteger(p[1]) && p[1] >= p[0] && p[1] - p[0] < RANGE_MAX) {
                const lines = near(list, i);
                const op = `${SIGN[p[2]] || '='}${operand(p)}`;
                for (let v = p[0]; v <= p[1]; v++) add(`v${v}`, op, place, lines);
            } else if (c.code === 111 && p[0] === 0) {
                add(`s${p[1]}`, `if ${p[2] === 0 ? 'ON' : 'OFF'}`, place, near(list, i));
            } else if (c.code === 111 && p[0] === 1) {
                add(`v${p[1]}`, `if ${CMP[p[4]] || '?'}${p[2] === 0 ? p[3] : `V${p[3]}`}`, place, near(list, i));
            } else if (c.code === 401) {
                // «\V[12]» в реплике: игра показывает значение — сама реплика и есть лучшая подсказка
                for (const m of String(p[0] || '').matchAll(SHOW_V)) add(`v${m[1]}`, 'shown', place, [cut(textOf(String(p[0]).replace(SHOW_V, '#')), LINE)]);
            } else if (c.code === 355 || c.code === 655 || (c.code === 111 && p[0] === 12)) {
                const s = String(c.code === 111 ? p[1] : p[0] || '');
                for (const m of s.matchAll(SCRIPT_V)) add(`v${m[1]}`, 'script', place, [cut(s, LINE)]);
                for (const m of s.matchAll(SCRIPT_S)) add(`s${m[1]}`, 'script', place, [cut(s, LINE)]);
            }
        }
    };
    const evName = (v) => { const t = flat(v); return !t || /^(?:EV)?\d+$/i.test(t) ? '' : cut(textOf(t), 24); };
    for (const info of asArray(await d.read('MapInfos.json'))) {
        if (!info || !Number.isInteger(info.id)) continue;
        const map = await d.read(`Map${String(info.id).padStart(3, '0')}.json`);
        if (!map) continue;
        const where = placeName(map.displayName) || placeName(info.name) || `map ${info.id}`;
        for (const ev of asArray(map.events)) {
            if (!ev) continue;
            const place = [where, evName(ev.name)].filter(Boolean).join('/');
            for (const pg of asArray(ev.pages)) { if (pg) { page(pg.conditions, place); scan(pg.list, place); } }
        }
    }
    for (const ce of asArray(await d.read('CommonEvents.json'))) if (ce) scan(ce.list, `common event ${cut(textOf(ce.name), 24) || ce.id}`);
    for (const t of asArray(await d.read('Troops.json'))) if (t) for (const pg of asArray(t.pages)) if (pg) scan(pg.list, `battle ${cut(textOf(t.name), 24) || t.id}`);
    const out = new Map();
    for (const [key, u] of found) out.set(key, { n: u.n, ops: [...u.ops], use: [...u.text, ...u.bare].slice(0, USES) });
    return out;
}

// ---- Хранилище ----------------------------------------------------------------------------------------------------------
const storePath = (id) => path.join(gallery.mediaDir, id, 'cheat-names.json');
async function readStore(id) {
    try {
        const j = JSON.parse(await fsp.readFile(storePath(id), 'utf8'));
        if (j && j.v === VERSION && j.items && typeof j.items === 'object') return j;
    } catch { /* нет или испорчен — с нуля */ }
    return { v: VERSION, items: {} };
}
// Записи одной игры — по очереди: две пачки сразу затёрли бы друг друга. found: ключ → { t, g } или { miss: модель } — эта модель
// имени не поняла: её второй раз не спрашиваем, а другую (владелец сменил маленькую свою на большую) — спросим
const writes = new Map();
function save(id, lang, found) {
    const run = (writes.get(id) || Promise.resolve()).then(async () => {
        const store = await readStore(id);
        for (const [key, { src, value }] of found) {
            const was = store.items[key];
            store.items[key] = { ...(was && was.src === src ? was : {}), src, [lang]: value };
        }
        await fsp.mkdir(path.dirname(storePath(id)), { recursive: true });
        const tmp = `${storePath(id)}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        await fsp.writeFile(tmp, JSON.stringify(store));
        await fsp.rename(tmp, storePath(id));
    });
    writes.set(id, run.catch(() => {}));
    return run;
}

// ---- Ответ модели ---------------------------------------------------------------------------------------------------------
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;
const UKR = /[іїєґІЇЄҐ]/;
const REFUSAL = /\b(?:I can(?:'|no)?t|I cannot|I'm sorry|as an AI|content policy)\b|не могу (?:помочь|выполнить)|als KI/i;
const unquote = (s) => flat(String(s || '').replace(/^["«„“'\s]+|["»“”'\s]+$/g, ''));
// Подпись → { t, g } или null: пусто, отказ, иероглифы, не тот язык (по-русски — кириллицей и не по-украински). Голая строка
// вместо { t, g } — подпись без группы: так отвечают маленькие модели
function labelOf(v, lang) {
    if (typeof v === 'string') v = { t: v };
    if (!v || typeof v !== 'object') return null;
    const t = cut(unquote(v.t), LABEL_MAX);
    if (!t || CJK.test(t) || REFUSAL.test(t)) return null;
    if (lang === 'ru' ? !/\p{sc=Cyrillic}/u.test(t) || UKR.test(t) : /\p{sc=Cyrillic}/u.test(t)) return null;
    return { t, g: GROUPS.includes(v.g) ? v.g : '' };
}

// ---- Ход ---------------------------------------------------------------------------------------------------------------
const llmOf = () => llm.llmConfig(secret('llm'));
const jobs = new Map();          // игра → { lang, done, total, promise }
const lastError = new Map();     // игра → почему встал прошлый раз (key, quota, busy)
// Подмены для тестов: служба перевода (счётчик $, отметка «денег нет») и fetch нейросети
// names(id, lang) → Map(написание → имя): имена героев, как их пишет «Кто есть кто» (people.shownNames)
const deps = { translate: null, fetch: null, timeout: 0, backoff: null, names: null, namesMs: 8000 };
const translate = () => deps.translate || require('./translate.js');
// Герои для запроса: { name, as } — «as», как имя пишет «Кто есть кто» (Слова игры, словарь перевода, правка владельца); без него
// модель сама решала, «Рина» или «Лина». Не ответил за namesMs — без «as», как прежде
async function actorsFor(id, lang, actors) {
    let timer;
    const shown = await Promise.race([Promise.resolve().then(() => (deps.names || require('./people.js').shownNames)(id, lang)).catch(() => null),
        new Promise((done) => { timer = setTimeout(() => done(null), deps.namesMs); })]);
    clearTimeout(timer);
    return actors.map((name) => {
        const as = shown instanceof Map ? shown.get(name) : '';
        return as && as !== name ? { name, as } : { name };
    });
}
const langOf = (v) => (LANGS.includes(v) ? v : 'en');

// Что осталось подписать на этом языке: одно имя — один раз, со всеми его номерами. Не понятое этой моделью — уже не осталось
function todoOf(entries, store, lang, model = '') {
    const by = new Map();
    for (const e of entries) {
        if (!e.ok) continue;
        const it = store.items[e.key];
        const was = it && it.src === e.src ? it[lang] : null;
        if (was && (was.t || was.miss === model)) continue;
        const k = `${e.kind}\n${e.name}`;
        if (by.has(k)) by.get(k).keys.push(e.key);
        else by.set(k, { kind: e.kind, name: e.name, keys: [e.key], src: new Map() });
        by.get(k).src.set(e.key, e.src);
    }
    return [...by.values()];
}

// Цена сейчас ($ этого часа: у DeepSeek ночью и в выходные вдвое дешевле) и время; цены своей службы не знаем — usd null
function priceOf(n, c) {
    const requests = Math.ceil(n / BATCH);
    const per = Math.min(n, BATCH);
    const { usd, sec } = llm.estimateAsk({ requests, prompt: RATE.base + RATE.hit + per * RATE.perName, cached: RATE.hit, completion: per * RATE.out, sec: RATE.sec }, c);
    const p = llm.priceOf(c);
    const peak = !!(p && llm.PRICES[c.model] && p.miss === llm.PRICES[c.model].miss);
    return { usd: usd ? usd[peak ? 1 : 0] : null, sec };
}

// Для чит-меню → { labels: { v: { номер: { t, g } }, s: {…} }, state: 'idle' | 'running', done, total, price?, error? }. price
// ({ todo, usd, sec }) и error — только владельцу и только когда ключ нейросети задан: остальным кнопки нет
async function state(id, lang, { owner = false } = {}) {
    lang = langOf(lang);
    const job = jobs.get(id);
    const mine = !!job && job.lang === lang;
    const out = { labels: { v: {}, s: {} }, state: mine ? 'running' : 'idle', done: mine ? job.done : 0, total: mine ? job.total : 0 };
    const d = await dataOf(id);
    if (!d) return out;
    const { entries } = await entriesOf(id, d);
    const store = await readStore(id);
    for (const e of entries) {
        const v = store.items[e.key];
        if (v && v.src === e.src && v[lang]?.t) out.labels[e.kind][e.id] = v[lang];
    }
    const c = owner ? llmOf() : null;
    if (c) {
        const todo = todoOf(entries, store, lang, c.model);
        out.price = { todo: todo.length, ...priceOf(todo.length, c) };
        const err = !job && lastError.get(id);
        if (err) out.error = err;
    }
    return out;
}

// Подписать то, что осталось (limit — первые столько имён; для проверки на выборке). Фоном; ответ — как state владельца
async function start(id, lang, { limit = 0 } = {}) {
    lang = langOf(lang);
    if (jobs.has(id)) return state(id, lang, { owner: true });
    const c = llmOf();
    if (!c) throw Object.assign(new Error('Нейросеть не настроена'), { status: 409, reason: 'no-engine' });
    // Проход занят сразу, до чтения данных: второе нажатие в эти доли секунды не начнёт второй, платный
    const job = { lang, done: 0, total: 0 };
    jobs.set(id, job);
    let list;
    let d;
    try {
        d = await dataOf(id);
        if (!d) throw Object.assign(new Error('У игры нет данных RPG Maker MV/MZ'), { status: 409, reason: 'no-data' });
        list = todoOf((await entriesOf(id, d)).entries, await readStore(id), lang, c.model);
    } catch (e) { jobs.delete(id); throw e; }
    if (limit > 0) list = list.slice(0, limit);
    if (!list.length) { jobs.delete(id); return state(id, lang, { owner: true }); }
    job.total = list.length;
    lastError.delete(id);
    // Одна строка журнала расходов на весь проход
    job.book = spend.tab({ kind: 'cheats', game: id, model: c.model, est: priceOf(list.length, c).usd, pay: (usd) => translate().addCost('llm', usd) });
    job.promise = run(id, lang, d, list, c, job).catch((e) => { lastError.set(id, 'busy'); console.error(`[Подписи читов] ${id}:`, e.message); }).finally(() => { jobs.delete(id); return job.book.close(); });
    return state(id, lang, { owner: true });
}

async function run(id, lang, d, list, c, job) {
    const actors = await actorsFor(id, lang, (await entriesOf(id, d)).actors);
    const uses = await usesOf(d, new Set(list.flatMap((x) => x.keys)));
    const system = prompt(lang);
    const batches = [];
    for (let i = 0; i < list.length; i += BATCH) batches.push(list.slice(i, i + BATCH));
    let next = 0;
    let fails = 0;
    let good = 0;
    let bad = 0;
    let labeled = 0;
    let stop = '';
    let usd = 0;
    const worker = async () => {
        while (!stop && next < batches.length) {
            const batch = batches[next++];
            const items = batch.map((x) => {
                // Места и действия — со всех номеров одного имени: у копий («好感度» в двух местах списка) подсказки разные
                const all = x.keys.map((k) => uses.get(k)).filter(Boolean);
                const ops = [...new Set(all.flatMap((u) => u.ops))].slice(0, OPS);
                const use = [...new Set(all.flatMap((u) => u.use))].slice(0, USES);
                const n = all.reduce((s, u) => s + u.n, 0);
                return { id: x.keys[0], kind: x.kind === 'v' ? 'variable' : 'switch', name: x.name, ...(ops.length ? { ops } : {}), n, ...(use.length ? { use } : {}) };
            });
            try {
                // Язык ответа — последним полем: модель держится того, что прочла последним
                const r = await llm.askJSON({ system, user: { actors, items, answer_language: llm.LANG_NAME[lang] }, maxTokens: 1600 }, c,
                    { fetch: deps.fetch || undefined, timeout: deps.timeout || undefined, backoff: deps.backoff || undefined });
                if (Number.isFinite(r.cost)) usd += r.cost;
                await job.book.add(r);
                fails = 0;
                // Не JSON — пачку не помечаем: следующий проход спросит её снова. JSON — что модель не поняла, помечаем её именем:
                // второй раз за то же имя ей не платим
                if (!r.json) {
                    if (!good && ++bad >= BAD_MAX) stop = 'busy';
                } else {
                    const found = new Map();
                    let n = 0;
                    for (const x of batch) {
                        const v = labelOf(r.json[x.keys[0]], lang);
                        if (v) n++;
                        for (const k of x.keys) found.set(k, { src: x.src.get(k), value: v || { miss: c.model } });
                    }
                    await save(id, lang, found);
                    labeled += n;
                    if (n) good++;
                    else if (!good && ++bad >= BAD_MAX) stop = 'busy';
                }
            } catch (e) {
                await job.book.add(e);
                if (e.status === 401 || e.status === 403) stop = 'key';
                else if (e.status === 402 || e.quota) {
                    if (stop !== 'quota') { stop = 'quota'; await translate().markExhausted('llm').catch(() => {}); }
                }
                else if (++fails >= FAILS_MAX) stop = 'busy';
            }
            job.done += batch.length;
        }
    };
    await Promise.all([worker(), worker()]);
    if (stop) lastError.set(id, stop);
    console.log(`[Подписи читов] ${id}: подписано ${labeled} из ${job.total}${usd ? `, ≈$${usd.toFixed(4)}` : ''}${stop ? `, остановлено (${stop})` : ''}`);
}

// Тестам: дождаться фонового прохода
const running = (id) => jobs.get(id)?.promise || Promise.resolve();

module.exports = { state, start, running, prompt, meaningless, nameOf, labelOf, usesOf, entriesOf, dataOf, todoOf, deps, RATE, BATCH };
