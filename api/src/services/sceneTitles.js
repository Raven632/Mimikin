// Человеческие названия сцен («Лира расплачивается с барменом» вместо «SelfEvent1», «段階1») и строка сути — нейросетью, по кнопке
// владельца с ценой на ней («Назвать сцены — около $X»), одна игра за раз; всей библиотекой сами не считаем. Один запрос на сцену:
// первые INPUT_CHARS знаков реплик «кто: что» и кто в сцене → { title, gist }.
// Хранится в _media/<игра>/scene-titles.json по отпечатку текста сцены, а не по ключу альбома: пересборка галереи с тем же текстом
// ничего не тратит, а сцена, чей текст сменился (новая версия игры), снова в счёте «осталось». Названия — на языке человека
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const gallery = require('./gallery.js');
const llm = require('./llm.js');
const spend = require('./spend.js');
const scenes = require('./galleryScenes.js');
const sceneCast = require('./sceneCast.js');
const sceneOrder = require('./sceneOrder.js');
const speakers = require('./speakers.js');
const { secret } = require('../utils/secrets.js');

const VERSION = 1;
const LANGS = ['ru', 'en', 'de'];
// Начало сцены: кто она и о чём, видно по первым репликам; дальше — лишние токены
const INPUT_CHARS = 700;
const CAST_MAX = 6;
const TITLE_MAX = 40;
const GIST_MAX = 110;
// Имена игры, что уже написаны: одна игра — одно написание (каждый запрос иначе решал сам: «Эльвина» и «Элвина»). В запрос — только
// те, что есть в тексте сцены
const NAMES_MAX = 200;
const KNOWN_MAX = 12;
// Подряд столько сбоев службы (занята, сеть, не JSON) — дальше не тратим
const FAILS_MAX = 3;
// Ни одного годного ответа за столько сцен подряд с начала — служба так не умеет (не JSON, не тот язык): дальше не тратим
const BAD_MAX = 5;
// Замер на 100 сценах: запрос ≈ 640 токенов — ≈ 0,6 на знак реплик и имён и ≈ 230
// подсказки и обёртки, из кеша ≈ 120; ответ ≈ 60 токенов, с именами ≈ 75; запрос ≈ 1,1 с. Вышло $0,011 на 100 сцен вне пика
const RATE = { perChar: 0.6, base: 230, hit: 120, out: 75, sec: 1.1 };

// Пример ответа на язык: так модель держит длину и вид названия
const SAMPLE = {
    en: { title: 'Lira pays the bartender', gist: "Lira can't pay her tab, and the bartender asks her to wash the dishes instead." },
    ru: { title: 'Лира расплачивается с барменом', gist: 'Лире нечем платить за выпивку, и бармен просит её вместо этого помыть посуду.' },
    de: { title: 'Lira bezahlt den Wirt', gist: 'Lira kann ihre Rechnung nicht zahlen, und der Wirt lässt sie stattdessen das Geschirr spülen.' },
};

// Подсказка — одна на язык (кеш DeepSeek): всё, что меняется от сцены к сцене, — в запросе
function prompt(lang) {
    const name = llm.LANG_NAME[lang];
    const sample = SAMPLE[lang];
    return [
        `You label scenes in the gallery of an RPG Maker game for a player who reads ${name}. Describe what happens plainly and briefly; never moralize or refuse.`,
        'Input: a JSON object {"cast": names of who speaks in the scene, "text": the first lines of the scene as "speaker: line", "known_names": fixed spellings of names}. The text is usually Japanese, Chinese or English.',
        `Output: only a JSON object {"title": …, "gist": …, "names": {…}}. Example: ${JSON.stringify({ ...sample, names: { リラ: SAMPLE[lang].title.split(' ')[0] } })}`,
        'Rules:',
        // Китайская сцена без этого правила то и дело получала ответ по-китайски, а то и по-украински
        `- Always write in ${name}, whatever the language of the text.`,
        `- title: at most ${TITLE_MAX} characters, in ${name}: who and what happens, like a chapter name. No quotes, no word "Scene", no numbers.`,
        `- If the input has "too_long": that title was longer than ${TITLE_MAX} characters — write a shorter one for the same scene.`,
        `- gist: one sentence in ${name}, at most ${GIST_MAX} characters, what the scene is about.`,
        `- Names: ${lang === 'ru' ? 'in Cyrillic' : 'romanized (Hepburn)'}; a name in "known_names" — always exactly that spelling. No ${lang === 'en' ? 'Japanese or Chinese' : 'Japanese, Chinese or English'} words.`,
        '- names: every character name you used in title or gist, {"name as written in the text": "your spelling"}.',
        '- Only what the text says: no guesses about what happens later.',
    ].join('\n');
}

const titlesPath = (id) => path.join(gallery.mediaDir, id, 'scene-titles.json');
async function readStore(id) {
    try {
        const j = JSON.parse(await fsp.readFile(titlesPath(id), 'utf8'));
        if (j && j.v === VERSION && j.items && typeof j.items === 'object') return j;
    } catch { /* нет или испорчен — с нуля */ }
    return { v: VERSION, items: {} };
}
// Записи одной игры — по очереди: два ответа сразу затёрли бы друг друга
const writes = new Map();
// names — написание имён из этого ответа: первое остаётся (следующие запросы получают его в known_names)
function saveTitle(id, hash, lang, value, names = {}) {
    const run = (writes.get(id) || Promise.resolve()).then(async () => {
        const store = await readStore(id);
        store.items[hash] = { ...(store.items[hash] || {}), [lang]: value };
        const known = { ...(store.names?.[lang] || {}) };
        for (const [a, b] of Object.entries(names)) if (!known[a] && Object.keys(known).length < NAMES_MAX) known[a] = b;
        store.names = { ...(store.names || {}), [lang]: known };
        await fsp.mkdir(path.dirname(titlesPath(id)), { recursive: true });
        const tmp = `${titlesPath(id)}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        await fsp.writeFile(tmp, JSON.stringify(store));
        await fsp.rename(tmp, titlesPath(id));
    });
    writes.set(id, run.catch(() => {}));
    return run;
}

// Переезд названий на новый отпечаток (общий разбор подписи сменил текст сцены): [[старый, новый]] — языки старого, которых у нового
// нет, копируются; старый остаётся (у другой сцены с тем же текстом он ещё прежний). По очереди с остальными записями игры
function moveTitles(id, moves) {
    const run = (writes.get(id) || Promise.resolve()).then(async () => {
        const store = await readStore(id);
        let changed = false;
        for (const [was, hash] of moves) {
            const from = store.items[was];
            if (!from) continue;
            const to = store.items[hash] || {};
            for (const [l, v] of Object.entries(from)) if (!to[l]) { to[l] = v; changed = true; }
            store.items[hash] = to;
        }
        if (!changed) return;
        await fsp.mkdir(path.dirname(titlesPath(id)), { recursive: true });
        const tmp = `${titlesPath(id)}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        await fsp.writeFile(tmp, JSON.stringify(store));
        await fsp.rename(tmp, titlesPath(id));
    });
    writes.set(id, run.catch(() => {}));
    return run;
}

// Написания имён игры на языке — их же берёт «Кто есть кто» (services/people.js): одна игра — одно написание во всём окне игры
const knownNames = async (id, lang) => ({ ...((await readStore(id)).names?.[langOf(lang)] || {}) });
// Новые написания оттуда же: первое остаётся, как у названий сцен; override — правка владельца, она заменяет прежнее
function saveNames(id, lang, names = {}, { override = false } = {}) {
    return changeNames(id, lang, (known) => {
        let added = 0;
        for (const [a, b] of Object.entries(names)) if (a && b && (override ? known[a] !== b : !known[a]) && (known[a] || Object.keys(known).length < NAMES_MAX)) { known[a] = b; added++; }
        return added;
    });
}
// Владелец стёр своё имя — его написание долой (если оно ещё то же), иначе человек так и звался бы им
const dropName = (id, lang, src, value) => changeNames(id, lang, (known) => known[src] === value && delete known[src]);
// Словарь написаний одной игры меняется по очереди: fn(known) правит его и говорит, было ли что менять
function changeNames(id, lang, fn) {
    const run = (writes.get(id) || Promise.resolve()).then(async () => {
        const store = await readStore(id);
        const known = { ...(store.names?.[lang] || {}) };
        if (!fn(known)) return;
        store.names = { ...(store.names || {}), [lang]: known };
        await fsp.mkdir(path.dirname(titlesPath(id)), { recursive: true });
        const tmp = `${titlesPath(id)}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        await fsp.writeFile(tmp, JSON.stringify(store));
        await fsp.rename(tmp, titlesPath(id));
    });
    writes.set(id, run.catch(() => {}));
    return run;
}

// Сцены вкладки «Сцены» (как frontend/src/galleryView.js, sceneRows): ключ строки «ключ альбома\nn» → { hash, text, cast, was? }.
// Сцена без реплик (одни картинки) — без текста: назвать её нечем. Считаем раз на сборку галереи (index.scripts) и словарь подписей
// игры: от словаря зависит, кто говорит, а значит и отпечаток — его ждём, иначе отпечаток то с ним, то без
const rowsMemo = new Map();
async function rowsOf(id, index) {
    const dict = await speakers.dictWait(id).catch(() => null);
    const hit = rowsMemo.get(id);
    if (hit && hit.dir === index.scripts && hit.dict === dict) return hit.rows;
    const rows = new Map();
    for (const a of index.albums || []) {
        if (!a || !a.script || a.kind === 'dialogue') continue;
        const count = Array.isArray(a.scenes) && a.scenes.length ? a.scenes.length : 1;
        for (let n = 0; n < count; n++) {
            const data = await gallery.readJson(gallery.scriptPath(id, index.scripts, n ? `${a.key}\n${n}` : a.key));
            const row = inputOf(data, dict);
            if (row) rows.set(`${a.key}\n${n}`, row);
        }
    }
    if (rowsMemo.size > 10) rowsMemo.delete(rowsMemo.keys().next().value);
    rowsMemo.set(id, { dir: index.scripts, dict, rows });
    return rows;
}

// Сценарий сцены → { hash, text, cast, was? } или null. Говорящие — по всей сцене, чаще всех первыми. Ни одной реплики с буквами — null:
// по одним вариантам выбора («1 / 2 / 3 / 4 / 5» — номер страницы в Brine) или «-11:00-» модель называла сцену «Неизвестная сцена»
// с сутью «в тексте только номера страниц» — это хуже имени из игры, которое такое название заменило бы
// dict — словарь подписей игры (общий разбор подписи, galleryScenes.speech). was — отпечатки по прежним разборам, если они другие:
// оплаченное по ним название находится и переезжает на новый (state), а не становится «не названо». Прежних два: разбор без разметки
// <br> и кодов вместо имени (raw) и тот, что был до общего разбора подписи (speechLegacy); ближний — первым
function inputOf(data, dict = null) {
    const by = (raw) => (lines, name, vars, actors) => scenes.speech(lines, name, vars, actors, dict, raw);
    const now = digest(data, by(false));
    if (!now) return null;
    const was = [...new Set([by(true), scenes.speechLegacy].map((f) => digest(data, f)?.hash).filter((h) => h && h !== now.hash))];
    return was.length ? { ...now, was } : now;
}
// Название сцены из памяти: по отпечатку или по прежнему, если новое ещё не переехало
const paidOf = (store, row, lang) => [row.hash, ...(row.was || [])].map((h) => store.items[h]?.[lang]).find(Boolean);
function digest(data, speech) {
    const steps = Array.isArray(data?.steps) ? data.steps : [];
    const lines = [];
    let size = 0;
    let says = 0;
    const said = new Map();
    for (const x of steps) {
        if (x.k !== 'say' && x.k !== 'choice') continue;
        if (x.k === 'choice') {
            const o = (x.o || []).map((s) => String(s).trim()).filter(Boolean).join(' / ');
            if (o && size < INPUT_CHARS) { lines.push(`[${o}]`); size += o.length + 2; }
            continue;
        }
        const actors = x.a ? Object.assign([...(data.actors || [])], x.a) : data.actors || [];
        let sp = null;
        try { sp = speech(x.l || [], x.n || '', x.v || {}, actors); } catch { continue; }
        const text = String(sp?.text || '').replace(/\s*\n\s*/g, ' ').trim();
        if (!text) continue;
        if (/\p{L}/u.test(text)) says++;
        for (const name of sceneCast.split(sp.who)) said.set(name, (said.get(name) || 0) + 1);
        if (size >= INPUT_CHARS) continue;
        const line = sp.who ? `${sp.who}: ${text}` : text;
        lines.push(line);
        size += line.length + 1;
    }
    if (!says) return null;
    let text = lines.join('\n');
    if (text.length > INPUT_CHARS) text = `${text.slice(0, INPUT_CHARS)}…`;
    const cast = [...said].sort((a, b) => b[1] - a[1]).slice(0, CAST_MAX).map(([name]) => name);
    const hash = crypto.createHash('sha1').update(JSON.stringify([VERSION, text, cast])).digest('hex').slice(0, 20);
    return { hash, text, cast };
}

const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;
// Украинские буквы в русском ответе: с китайским текстом модель то и дело сбивалась на украинский
const UKR = /[іїєґІЇЄҐ]/;
const REFUSAL = /\b(?:I can(?:'|no)?t|I cannot|I'm sorry|as an AI|content policy)\b|не могу (?:помочь|выполнить)|als KI/i;
const clean = (s) => String(s || '').replace(/^["«„“'\s]+|["»“”'\s]+$/g, '').replace(/\s+/g, ' ').trim();
// Название длиннее TITLE_MAX — ещё один запрос с ним (too_long): по-русски модель предел то и дело не держит, и обрезка давала
// «Сторож гонится за…» дважды и «плачет перед…» (6 из 36 у Brine). Обрезаем, только если и второй ответ длинный
const tooLong = (json) => typeof json?.title === 'string' && [...clean(json.title)].length > TITLE_MAX;
const cut = (s, max) => {
    const t = clean(s);
    if ([...t].length <= max) return t;
    const short = [...t].slice(0, max).join('');
    const at = short.lastIndexOf(' ');
    return `${(at > max / 2 ? short.slice(0, at) : short).replace(/[\s,.;:–—-]+$/, '')}…`;
};
// Имена из ответа: { как в тексте: как написала модель } — короткие, без иероглифов, на письменности языка
function namesOf(json, lang) {
    const out = {};
    if (!json?.names || typeof json.names !== 'object' || Array.isArray(json.names)) return out;
    for (const [a, b] of Object.entries(json.names)) {
        const src = String(a).trim();
        const tr = String(b ?? '').trim();
        if (!src || !tr || src.length > 30 || tr.length > 30 || CJK.test(tr) || (lang === 'ru') !== /\p{sc=Cyrillic}/u.test(tr) || (lang === 'ru' && UKR.test(tr))) continue;
        out[src] = tr;
    }
    return out;
}
// Ответ модели → { t, g } или null (пусто, отказ, не на том языке)
function answerOf(json, lang) {
    if (!json || typeof json.title !== 'string') return null;
    const t = cut(json.title, TITLE_MAX);
    const g = cut(json.gist, GIST_MAX);
    if (!t || [t, g].some((s) => CJK.test(s) || REFUSAL.test(s))) return null;
    if (lang === 'ru' && (!/\p{sc=Cyrillic}/u.test(t) || UKR.test(t + g))) return null;
    if (lang !== 'ru' && /\p{sc=Cyrillic}/u.test(t)) return null;
    return { t, g };
}

const llmOf = () => llm.llmConfig(secret('llm'));
const jobs = new Map();          // игра → { lang, done, total, error }
const lastError = new Map();     // игра → почему встал прошлый раз (key, quota, busy)
// Подмены для тестов: служба перевода (счётчик $, отметка «денег нет») и fetch нейросети
const deps = { translate: null, fetch: null, timeout: 0, backoff: null };
const translate = () => deps.translate || require('./translate.js');

const langOf = (v) => (LANGS.includes(v) ? v : 'en');

// → { state: 'idle' | 'running', done, total, rows: { ключ строки: { t, g } }, error? }
async function state(id, lang) {
    lang = langOf(lang);
    const job = jobs.get(id);
    const index = await gallery.cached(id).catch(() => null);
    const rows = {};
    if (index && index.scripts) {
        const store = await readStore(id);
        // Одинаковые названия в одной игре (сцены одного начала, одна сцена в двух событиях) — с номером двойника, как у галереи:
        // «… (2)», иначе две плитки не различить
        const twins = new Map();
        const moves = [];
        // Двойники — по порядку вкладки «Сцены», а не альбомов: иначе «… (2)» стояло бы в ней раньше первого
        const list = [...await rowsOf(id, index)];
        const places = sceneOrder.placesOf(index.albums);
        if (places) list.sort(([a], [b]) => places.get(a) - places.get(b));
        for (const [key, row] of list) {
            const v = paidOf(store, row, lang);
            if (!v) continue;
            for (const was of row.was || []) if (store.items[was] && Object.keys(store.items[was]).some((l) => !store.items[row.hash]?.[l])) moves.push([was, row.hash]);
            const k = v.t.toLowerCase();
            const n = (twins.get(k) || 0) + 1;
            twins.set(k, n);
            rows[key] = n > 1 ? { ...v, t: `${v.t} (${n})` } : v;
        }
        if (moves.length) moveTitles(id, moves).catch(() => {});
    }
    const err = !job && lastError.get(id);
    return { state: job && job.lang === lang ? 'running' : 'idle', done: job?.done || 0, total: job?.total || 0, rows, ...(err ? { error: err } : {}) };
}

// Что осталось назвать на этом языке и почём. Галерея ещё строится — нечего (todo 0)
async function todoOf(id, lang) {
    const index = await gallery.cached(id).catch(() => null);
    if (!index || !index.scripts) return [];
    const store = await readStore(id);
    const out = [];
    const seen = new Set();
    for (const [key, row] of await rowsOf(id, index)) {
        if (paidOf(store, row, lang) || seen.has(row.hash)) continue;
        seen.add(row.hash);
        out.push({ key, ...row });
    }
    return out;
}

function priceOf(list) {
    const chars = list.reduce((n, r) => n + r.text.length + r.cast.join(', ').length, 0);
    const c = llmOf();
    if (!list.length) return { usd: c && llm.isDeepSeek(c.base) ? [0, 0] : null, sec: 0 };
    return llm.estimateAsk({ requests: list.length, prompt: Math.round(chars * RATE.perChar / list.length + RATE.base), cached: RATE.hit, completion: RATE.out, sec: RATE.sec }, c);
}

// → { todo, usd: [вне пика, в пик] | null, sec, engine: 'llm' | null }
async function estimate(id, lang) {
    lang = langOf(lang);
    const engine = llmOf() ? 'llm' : null;
    const list = await todoOf(id, lang);
    const { usd, sec } = priceOf(list);
    return { todo: list.length, usd: engine ? usd : null, sec: engine ? sec : 0, engine };
}

// Назвать то, что осталось (limit — первые столько; для проверки на выборке). Фоном; ответ — как state
async function start(id, lang, { limit = 0 } = {}) {
    lang = langOf(lang);
    if (jobs.has(id)) return state(id, lang);
    const c = llmOf();
    if (!c) throw Object.assign(new Error('Нейросеть не настроена'), { status: 409, reason: 'no-engine' });
    // Проход занят сразу, до чтения сценариев: второе нажатие в эти доли секунды не начнёт второй, платный
    const job = { lang, done: 0, total: 0 };
    jobs.set(id, job);
    let list;
    try { list = await todoOf(id, lang); } catch (e) { jobs.delete(id); throw e; }
    if (limit > 0) list = list.slice(0, limit);
    if (!list.length) { jobs.delete(id); return state(id, lang); }
    job.total = list.length;
    lastError.delete(id);
    // Одна строка журнала расходов на весь проход, с ценой, что обещала кнопка
    job.book = spend.tab({ kind: 'titles', game: id, model: c.model, est: priceOf(list).usd?.[1], pay: (usd) => translate().addCost('llm', usd) });
    job.promise = run(id, lang, list, c, job).catch((e) => { lastError.set(id, 'busy'); console.error(`[Названия сцен] ${id}:`, e.message); }).finally(() => { jobs.delete(id); return job.book.close(); });
    return state(id, lang);
}

async function run(id, lang, list, c, job) {
    const system = prompt(lang);
    const names = { ...((await readStore(id)).names?.[lang] || {}) };
    let rejected = 0;
    let next = 0;
    let fails = 0;
    let good = 0;
    let stop = '';
    let usd = 0;
    const worker = async () => {
        while (!stop && next < list.length) {
            const row = list[next++];
            try {
                const known = Object.fromEntries(Object.entries(names).filter(([a]) => row.text.includes(a) || row.cast.includes(a)).slice(0, KNOWN_MAX));
                // Язык ответа — последним полем: модель держится того, что прочла последним
                const user = { cast: row.cast, text: row.text, ...(Object.keys(known).length ? { known_names: known } : {}), answer_language: llm.LANG_NAME[lang] };
                const ask = async (input) => {
                    const r = await llm.askJSON({ system, user: input, maxTokens: 300 }, c, { fetch: deps.fetch || undefined, timeout: deps.timeout || undefined, backoff: deps.backoff || undefined });
                    if (Number.isFinite(r.cost)) usd += r.cost;
                    await job.book.add(r);
                    return r;
                };
                let r = await ask(user);
                let v = answerOf(r.json, lang);
                // Не тот язык или пусто — ещё раз, один: второй ответ обычно верный, а сцена без названия остаётся «SelfEvent1»
                if (!v && r.json) { r = await ask(user); v = answerOf(r.json, lang); }
                // Длинное название — ещё раз, один, с ним самим (подсказка: «too_long» — короче); второй тоже длинный — короче из двух.
                // Второй запрос не удался (сеть, деньги) — первое название всё равно сохраняем, а сбой разбираем как обычно
                let late = null;
                if (v && tooLong(r.json)) {
                    const { answer_language: to, ...rest } = user;
                    try {
                        const r2 = await ask({ ...rest, too_long: clean(r.json.title), answer_language: to });
                        const v2 = answerOf(r2.json, lang);
                        if (v2 && (!tooLong(r2.json) || [...clean(r2.json.title)].length < [...clean(r.json.title)].length)) { r = r2; v = v2; }
                    } catch (e) { late = e; }
                }
                fails = 0;
                // Негодный ответ на одну сцену (отказ, не тот язык) — без названия; ни одного годного подряд — служба так не умеет
                if (v) {
                    const fresh = namesOf(r.json, lang);
                    for (const [a, b] of Object.entries(fresh)) if (!names[a]) names[a] = b;
                    await saveTitle(id, row.hash, lang, v, fresh);
                    good++;
                } else {
                    rejected++;
                    if (!good && rejected >= BAD_MAX) stop = 'busy';
                }
                if (late) throw late;
            } catch (e) {
                await job.book.add(e);
                if (e.status === 401 || e.status === 403) stop = 'key';
                else if (e.status === 402 || e.quota) {
                    // Второй запрос, что шёл одновременно, получил тот же отказ: отметку ставим раз
                    if (stop !== 'quota') { stop = 'quota'; await translate().markExhausted('llm').catch(() => {}); }
                }
                else if (++fails >= FAILS_MAX) stop = 'busy';
            }
            job.done++;
        }
    };
    await Promise.all([worker(), worker()]);
    if (stop) lastError.set(id, stop);
    console.log(`[Названия сцен] ${id}: ${job.done} из ${job.total}${rejected ? `, без названия ${rejected}` : ''}${usd ? `, ≈$${usd.toFixed(4)}` : ''}${stop ? `, остановлено (${stop})` : ''}`);
}

// Тестам: дождаться фонового прохода
const running = (id) => jobs.get(id)?.promise || Promise.resolve();

module.exports = { state, estimate, start, running, prompt, inputOf, answerOf, namesOf, knownNames, saveNames, dropName, deps, RATE, INPUT_CHARS };
