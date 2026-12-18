// «О чём игра» в окне игры: 2–3 строки без спойлеров на языке человека и описание с сайта в переводе (кнопка «Оригинал» — как
// было). Нейросеть — одним запросом по описанию и именам героев; без её ключа, но с ключом DeepL — только перевод описания;
// ни того, ни другого — ничего нового. Хранится в game_about на игру и язык; описание сменилось (отпечаток src) — строка
// устарела (stale), пока не сделают новую. Делает владелец кнопкой с ценой; сам, когда окно игры открыли, — только если он
// включил about_llm («Настройки»)
const crypto = require('crypto');
const path = require('path');
const dbService = require('../db/database.js');
const llm = require('./llm.js');
const spend = require('./spend.js');
const gallery = require('./gallery.js');
const { secret } = require('../utils/secrets.js');
const { option } = require('../utils/options.js');
const { shownTitle } = require('../utils/title.js');
const { readGameJson } = require('../utils/gameData.js');
const { classifyUnit, tally } = require('../utils/gamelang.js');

const LANGS = ['ru', 'en', 'de'];
// Описание длиннее — хвост (списки фич, ссылки, условия) о сути игры почти ничего не говорит, а перевод его — токены
const DESC_MAX = 4000;
const ABOUT_MAX = 400;
const CAST_MAX = 8;
const WAIT_MS = 15000;
// Замер 2026-11-12 на 5 играх: запрос ≈ 290 токенов подсказки и обёртки (из кеша — почти ничего: запросов мало)
// и ≈ 0,25 токена на знак английского описания; ответ ≈ 60 токенов строк и ≈ 0,5 токена на знак перевода; ≈ 1,5 с.
// Вышло $0,0001–0,00015 на игру вне пика
const RATE = { base: 290, hit: 0, perChar: 0.25, out: 60, outPerChar: 0.5, sec: 2 };

const deps = { translate: null, fetch: null, timeout: 0, backoff: null, wait: WAIT_MS };
const translate = () => deps.translate || require('./translate.js');
const pending = new Map();
// Не вышло (служба не ответила, ответ негодный) — сам, при открытии окна, не раньше чем через час: иначе каждое открытие — новый запрос
const failed = new Map();
const RETRY_MS = 3600e3;

const srcOf = (desc) => (desc ? crypto.createHash('sha1').update(desc).digest('hex').slice(0, 16) : '');
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;

// Язык описания: тот же разбор по строкам, что у текста игры (utils/gamelang.js), но без его порога в сотни букв — описание
// короче. Уже на языке человека — переводить нечего; не узнали (латиница без знакомых слов) — переводим
function descLang(desc) {
    const top = Object.entries(tally(String(desc).split(/\n+/).map(classifyUnit))).sort((a, b) => b[1] - a[1])[0];
    return top && top[1] >= 20 ? top[0] : '';
}
const needsTranslation = (desc, lang) => !!desc && descLang(desc) !== lang;
// «Перевод» почти слово в слово как оригинал — описание уже было на этом языке: короткое английское разбор по языкам не узнаёт
// (ему нужно 20 слов), и нейросеть переписывала английское по-английски с подписью «перевод» (5 игр, 12.11). Такой перевод не храним
const wordsOf = (s) => new Set(String(s).toLowerCase().match(/\p{L}{3,}/gu) || []);
function sameText(a, b) {
    const x = wordsOf(a);
    const y = wordsOf(b);
    if (!x.size || !y.size) return false;
    let n = 0;
    for (const w of y) if (x.has(w)) n++;
    return n / Math.min(x.size, y.size) >= 0.6;
}

// Строки «О чём игра»: 2–3, как просили. По длинному описанию модель то и дело пишет один абзац в 3–4 предложения (Starfall Inn en и
// de, Fallow Hearth, 12.11) — делим его по предложениям; строк больше трёх — сливаем соседние, ничего не теряя. И у записанных раньше
const LINES_MAX = 3;
// Конец предложения: знак после двух строчных букв или цифр (не «z. B.», «Dr.») и дальше пробел с заглавной, цифрой или кавычкой
const SENTENCE = /(?<=[\p{Ll}\p{N})»"”']{2}[.!?…])\s+(?=[\p{Lu}\p{N}«"„“(])/u;
function linesOf(text) {
    let parts = String(text || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
    if (parts.length === 1) parts = parts[0].split(SENTENCE).map((x) => x.trim()).filter(Boolean);
    if (parts.length <= LINES_MAX) return parts.join('\n');
    // Поровну: 4 предложения — 2 + 1 + 1, 5 — 2 + 2 + 1
    const out = [];
    for (let line = 0, i = 0; line < LINES_MAX; line++) {
        const size = Math.floor(parts.length / LINES_MAX) + (line < parts.length % LINES_MAX ? 1 : 0);
        out.push(parts.slice(i, i + size).join(' '));
        i += size;
    }
    return out.join('\n');
}

function systemPrompt(lang) {
    const name = llm.LANG_NAME[lang];
    return [
        `You write the "What the game is about" lines in ${name} for the page of an RPG Maker game in a game library.`,
        'Input: a JSON object {"title", "description": the store description, "cast": names of the main characters, "translate": true or false}.',
        'Output: only a JSON object {"about": "…", "desc": "…"}.',
        'Rules:',
        `- about: 2–3 short lines in ${name}, separated by "\\n": what the game is about and how it plays (setting, the heroine or hero, the goal, the kind of game). No spoilers: nothing about endings, twists or late events.`,
        '- Only from the description and the names. No guesses, no praise, no marketing words, no warnings.',
        `- desc: when "translate" is true, the whole description translated into ${name}, faithfully, with its line breaks; otherwise "". If the description is already in ${name}, "".`,
        `- Names${lang === 'ru' ? ' in Cyrillic' : ' romanized (Hepburn)'}, the same way in both fields. No Japanese or Chinese characters.`,
    ].join('\n');
}

// Имена героев: ряд «Кто в сценах» (самые частые), иначе Actors.json
async function castOf(id) {
    const table = await gallery.cast(id).catch(() => null);
    const names = (table?.scenes?.names || []).map(([n]) => n).filter(Boolean);
    if (names.length) return names.slice(0, CAST_MAX);
    const root = await gallery.contentRoot(id).catch(() => null);
    const actors = root ? await readGameJson(root, path.join(root, 'data', 'Actors.json')).catch(() => null) : null;
    return (Array.isArray(actors) ? actors : []).map((a) => String(a?.name || '').trim()).filter(Boolean).slice(0, CAST_MAX);
}

const gameOf = (id) => dbService.get().get('SELECT id, title, link, meta_locked, description FROM games WHERE id = ?', [id]);
const rowOf = (id, lang) => dbService.get().get('SELECT src, about, desc_text, engine, at FROM game_about WHERE game_id = ? AND lang = ?', [id, lang]);
const llmOf = () => llm.llmConfig(secret('llm'));
const deeplOn = () => !!secret('deepl');

async function store(id, lang, src, { about = '', desc = '', engine, usd = 0 }) {
    await dbService.get().run(`INSERT INTO game_about (game_id, lang, src, about, desc_text, engine, usd, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(game_id, lang) DO UPDATE SET src = excluded.src, about = excluded.about, desc_text = excluded.desc_text, engine = excluded.engine, usd = excluded.usd, at = excluded.at`,
    [id, lang, src, about, desc, engine, Number.isFinite(usd) ? usd : 0, Date.now()]);
}

async function viaLLM(id, lang, game, desc, c) {
    const wants = needsTranslation(desc, lang);
    const user = { title: shownTitle(game).title, description: desc.slice(0, DESC_MAX), cast: await castOf(id), translate: wants };
    const book = { kind: 'about', game: id, model: c?.model, est: priceFor(desc, lang, 'llm')?.usd, pay: (usd) => translate().addCost('llm', usd) };
    let r;
    try {
        r = await llm.askJSON({ system: systemPrompt(lang), user, maxTokens: wants ? 4000 : 400 }, c,
            { fetch: deps.fetch || undefined, timeout: deps.timeout || undefined, backoff: deps.backoff || undefined });
    } catch (e) {
        await spend.log(book, e);
        if (e.status === 402 || e.quota) await translate().markExhausted('llm').catch(() => {});
        throw e;
    }
    await spend.log(book, r);
    const a = answerOf(r.json, desc, wants);
    if (!a) throw Object.assign(new Error('нейросеть не дала строк'), { status: 502 });
    await store(id, lang, srcOf(desc), { about: a.about, desc: a.desc, engine: 'llm', usd: r.cost });
}

// Ответ модели → { about, desc } или null — строк нет или в них японский. Перевод с японским внутри или почти слово в слово как
// оригинал — не перевод: desc пустой, остаётся оригинал. Им же судит ответ «Проверить модель» (modelCheck.js)
function answerOf(json, desc, wants) {
    const clean = (s) => String(s || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    const about = linesOf(clean(json?.about).slice(0, ABOUT_MAX));
    if (!about || CJK.test(about)) return null;
    const out = wants ? clean(json?.desc) : '';
    return { about, desc: out && !CJK.test(out) && !sameText(desc, out) ? out : '' };
}

// DeepL — только описание, по абзацам; знаки — в счётчик месяца (translate.send). Знаки XML — экранируем
async function viaDeepL(id, lang, desc) {
    const lines = desc.slice(0, DESC_MAX).split('\n');
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const back = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const todo = lines.map((l, i) => [i, l]).filter(([, l]) => l.trim());
    const got = await translate().send('deepl', todo.map(([, l]) => l), todo.map(([, l]) => esc(l)), lang);
    if (!Array.isArray(got) || got.length !== todo.length) throw Object.assign(new Error('DeepL ответил не на все строки'), { status: 502 });
    const out = [...lines];
    todo.forEach(([i], k) => { out[i] = back(got[k]); });
    await store(id, lang, srcOf(desc), { desc: out.join('\n').trim(), engine: 'deepl' });
}

// Какой службой сделать: нейросеть (если на её счёте не кончились деньги); без неё — DeepL, если есть что переводить и его лимит
// не кончился; иначе null
async function engineFor(desc, lang) {
    const tl = translate();
    if (llmOf() && !(await tl.exhausted('llm').catch(() => false) && !(await tl.llmBack().catch(() => false)))) return 'llm';
    if (!deeplOn() || !needsTranslation(desc, lang)) return null;
    if (await tl.exhausted('deepl').catch(() => false) && !(await tl.deeplBack().catch(() => false))) return null;
    return 'deepl';
}

// Сделать (один раз на игру и язык сразу). → engine или null — нечем
async function make(id, lang) {
    lang = LANGS.includes(lang) ? lang : 'en';
    const game = await gameOf(id);
    const desc = String(game?.description || '').trim();
    if (!game || !desc) return null;
    const engine = await engineFor(desc, lang);
    if (!engine) return null;
    const key = `${id}\n${lang}`;
    if (!pending.has(key)) {
        const job = engine === 'llm' ? viaLLM(id, lang, game, desc, llmOf()) : viaDeepL(id, lang, desc);
        pending.set(key, job.then(() => failed.delete(key), (e) => { failed.set(key, Date.now()); throw e; }).finally(() => pending.delete(key)));
    }
    await pending.get(key);
    return engine;
}

function priceFor(desc, lang, engine) {
    if (engine === 'deepl') return { chars: Math.min(desc.length, DESC_MAX) };
    const chars = Math.min(desc.length, DESC_MAX);
    const out = RATE.out + (needsTranslation(desc, lang) ? chars * RATE.outPerChar : 0);
    const { usd } = llm.estimateAsk({ requests: 1, prompt: Math.round(RATE.base + chars * RATE.perChar), cached: RATE.hit, completion: Math.round(out) }, llmOf());
    // «около $X» — по цене часов пик: дешевле выйти может, дороже — нет
    return usd ? { usd: usd[1] } : null;
}

// → null (игры нет) или { about, desc, engine, stale, can?: { llm, deepl }, price?: { usd } | { chars } }. can и price — владельцу
async function about(id, lang, person, { auto = true } = {}) {
    lang = LANGS.includes(lang) ? lang : 'en';
    const game = await gameOf(id);
    if (!game) return null;
    const desc = String(game.description || '').trim();
    const src = srcOf(desc);
    let row = await rowOf(id, lang);
    // Сам — только с согласия владельца (about_llm): нет строки или описание сменилось. Ждём недолго, дальше допишется в базу
    if (auto && option('about_llm') && desc && (!row || row.src !== src) && !(Date.now() - (failed.get(`${id}\n${lang}`) || 0) < RETRY_MS) && (await engineFor(desc, lang))) {
        let timer;
        await Promise.race([make(id, lang).catch((e) => console.warn(`[О чём игра] ${id}: ${e.message}`)), new Promise((done) => { timer = setTimeout(done, deps.wait); })]);
        clearTimeout(timer);
        row = await rowOf(id, lang);
    }
    const stale = !!row && row.src !== src;
    const out = { about: row?.about ? linesOf(row.about) : null, desc: row?.desc_text || null, engine: row?.engine || null, stale };
    if (person && !person.isOwner) return out;
    const engine = desc ? await engineFor(desc, lang) : null;
    out.can = { llm: !!llmOf(), deepl: deeplOn() && needsTranslation(desc, lang) };
    if (engine && (!row || stale)) { const price = priceFor(desc, lang, engine); if (price) out.price = price; }
    return out;
}

module.exports = { about, make, systemPrompt, answerOf, descLang, needsTranslation, sameText, linesOf, deps, RATE };
