// «Своими словами» в библиотеке: человек пишет, что хочется («героиня — монахиня, без хоррора, есть русский перевод, короткая»), и
// нейросеть выбирает подходящие игры из ЕГО библиотеки, лучшие первыми, с причиной в одну строку. Запрос один: ей уходит сжатый
// список игр — название, теги, язык текста и переводы, статус и наигранное, «О чём игра» или начало описания.
// Список ограничен (CATALOG_CHARS, GAMES_MAX): около сотни игр влезают в окно своей модели на 16 тыс. токенов. Библиотека больше —
// сначала игры, где есть слова запроса (тот же поиск по тексту), потом недавние, и у них строки короче; ответ говорит, из скольких искали.
// «Без хоррора» сверяем сами: тег, который модель назвала исключённым, убирает игру из ответа, даже если слабая модель её выбрала;
// у horror — вместе с соседними тегами и словом в названии и описании.
// Видит человек только открытые ему игры (personal.overlay → gameAccess). Платит владелец — по правилам «Спросить игру» (ask.js):
// сам он ищет без потолка и видит цену на кнопке, люди — только если он разрешил (ask_people), в общем потолке дня ask_daily_cents
// и в тех же PER_PERSON запросах в сутки. Поиск пишется в ask_log строкой без игры (game_id ''), текста запроса там нет — только
// отпечаток. Тот же запрос по той же библиотеке за сутки — из журнала даром
const crypto = require('crypto');
const dbService = require('../db/database.js');
const llm = require('./llm.js');
const spend = require('./spend.js');
const ask = require('./ask.js');
const personal = require('./personal.js');
const hidden = require('./hidden.js');
const { normalizeTags } = require('../utils/tags.js');
const { isFormat } = require('../utils/catalogTags.js');
const { blockedTag } = require('../utils/blockedTags.js');
const { gameHit, NEAR_TAGS } = require('../utils/hiddenTags.js');
const { shownTitle } = require('../utils/title.js');
const { secret } = require('../utils/secrets.js');
const { option } = require('../utils/options.js');

const LANGS = ['ru', 'en', 'de'];
const Q_MAX = 300;
const DAY = 86400e3;
const KEEP = 200;
const RESULTS = 12;
const WHY_MAX = 160;
// Список игр в запросе: 36 000 знаков — около 10 тыс. токенов; с подсказкой и ответом — в окно своей модели на 16 тыс.
// Строка игры — не длиннее LINE_MAX; короткая (без «о чём») — у игр без слов запроса, когда вся библиотека не влезает
const CATALOG_CHARS = 36000;
const GAMES_MAX = 160;
const LINE_MAX = 420;
const TITLE_MAX = 70;
const ABOUT_MAX = 170;
const TAGS_MAX = 14;
const TAGS_SHORT = 8;
// Тег у большей части библиотеки игр не различает (как в подборе, recommend.js): он один раз в шапке, а не в каждой строке
const COMMON_SHARE = 0.8;
const COMMON_MIN = 10;
const PLAYED_SEC = 600;
const MAX_TOKENS = 900;
// Цена заранее: подсказка ≈ 520 токенов (одна на язык — из кеша), список ≈ 0,3 токена на знак (английский с русскими «о чём»),
// ответ ≈ 40 токенов на игру
const RATE = { system: 520, perChar: 0.3, completion: 40 * RESULTS + 60 };

const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/gu;
const LANG_WORD = { en: 'English', ru: 'Russian', de: 'German', ja: 'Japanese', zh: 'Chinese', ko: 'Korean', es: 'Spanish', fr: 'French', pt: 'Portuguese', it: 'Italian', pl: 'Polish', id: 'Indonesian' };
const STATUS_WORD = { done: 'finished', dropped: 'dropped', playing: 'playing', wish: 'planned', hold: 'on hold' };
const asArray = (v) => (Array.isArray(v) ? v : []);
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 20);
const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const cut = (s, n) => { const t = flat(s); return t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : t; };
const parseJson = (s, fallback) => { try { return JSON.parse(s) ?? fallback; } catch { return fallback; } };
const parseList = (s) => { const v = parseJson(s, []); return Array.isArray(v) ? v : []; };
const llmOf = () => llm.llmConfig(secret('llm'));
const isOwner = (p) => !p || p.isOwner || p.id === 'owner';
const userOf = (p) => (isOwner(p) ? 'owner' : p.id);
const hours = (sec) => { const h = sec / 3600; return h < 1 ? `${Math.max(1, Math.round(sec / 60))} min` : `${Math.round(h * 10) / 10} h`; };

// Подмены для тестов: служба перевода (счётчик $, «денег нет») и fetch нейросети
const deps = { translate: null, fetch: null, timeout: 0, backoff: null };
const translate = () => deps.translate || require('./translate.js');
const llmOpts = () => ({ fetch: deps.fetch || undefined, timeout: deps.timeout || undefined, backoff: deps.backoff || undefined });

// ---- Список игр ---------------------------------------------------------------------------------------------------------
// Игры человека с его статусом и наигранным; чужие (закрытые ему) overlay убирает
async function rowsOf(person) {
    const rows = await dbService.get().all(`SELECT id, title, link, meta_locked, tags, description, developer, text_lang, language,
        status, playtime, lastPlayed, rating, addedAt, shelved_at FROM games WHERE ready = 1`);
    const open = await personal.overlay(rows, person, { raw: true });
    // «Не показывать» в режиме «убирать» (services/hidden.js): такие игры нейросети не шлём — в сетке их всё равно нет, а платить
    // за их строки незачем. При «размывать» игра остаётся: её закрывает сама карточка
    const mine = await hidden.forPerson(person).catch(() => null);
    return mine?.mode === 'hide' && mine.match.size ? open.filter((row) => !gameHit(mine.match, row.tags)) : open;
}

// «О чём игра» (gameAbout.js) по играм: { id: { lang: строки } } и законченный перевод библиотеки: { id: язык }
async function extrasOf() {
    const db = dbService.get();
    const about = new Map();
    for (const r of await db.all("SELECT game_id, lang, about FROM game_about WHERE about != ''").catch(() => [])) {
        if (!about.has(r.game_id)) about.set(r.game_id, {});
        about.get(r.game_id)[r.lang] = r.about;
    }
    const mt = new Map();
    for (const r of await db.all("SELECT id, lang FROM game_translation WHERE lang != '' AND state = 'done' AND done > 0").catch(() => [])) mt.set(r.id, r.lang);
    return { about, mt };
}

// Язык текста: «Russian (translated from Japanese)», «Chinese, English»; перевод библиотеки и английский на сайтах переводов
function langLine(row, mtLang) {
    const text = parseJson(row.text_lang, null) || {};
    const name = (code) => LANG_WORD[code] || code;
    const langs = [...new Set([text.main, ...asArray(text.langs)].filter((x) => typeof x === 'string' && x))];
    const parts = [];
    if (langs.length) parts.push(`${langs.map(name).join(', ')}${text.original && !langs.includes(text.original) ? ` (translated from ${name(text.original)})` : ''}`);
    else if (flat(row.language)) parts.push(cut(row.language, 30));
    if (mtLang) parts.push(`machine translation to ${name(mtLang)} in the library`);
    return parts.join('; ');
}

function playLine(row) {
    const parts = [];
    if (row.status && row.status !== 'new') parts.push(STATUS_WORD[row.status] || row.status);
    const sec = row.playtime || 0;
    parts.push(sec >= PLAYED_SEC ? `played ${hours(sec)}` : row.lastPlayed || sec ? 'only opened' : 'not started');
    if (row.rating > 0) parts.push(`my rating ${row.rating}/5`);
    if (row.shelved_at) parts.push('on the shelf (files removed)');
    return parts.join(', ');
}

// Что известно об игре, один раз на запрос: теги без формата и закрытых тем, «о чём» на языке человека или начало описания
function infoOf(row, extras, lang) {
    const tags = normalizeTags(parseList(row.tags)).filter((t) => !blockedTag(t));
    const a = extras.about.get(row.id) || {};
    const about = a[lang] || a.en || Object.values(a)[0] || '';
    const desc = flat(row.description);
    return {
        row, tags,
        title: cut(shownTitle(row).title || row.id, TITLE_MAX),
        about: cut(about || desc, ABOUT_MAX),
        lang: langLine(row, extras.mt.get(row.id)),
        length: '',
        play: playLine(row),
        // Для поиска по тексту — всё сразу, на всех языках
        hay: [shownTitle(row).title, row.title, row.id, row.developer, ...tags, ...parseList(row.tags), ...Object.values(a), desc.slice(0, 1500)].map((x) => String(x || '').toLowerCase()).join('\n'),
    };
}

// Строка игры. short — без «о чём» и с самыми редкими тегами: так влезает больше игр
function lineOf(n, g, common, short = false) {
    const tags = g.tags.filter((t) => !isFormat(t) && !common.has(t)).slice(0, short ? TAGS_SHORT : TAGS_MAX);
    const parts = [`${n}. ${g.title}`];
    if (tags.length) parts.push(`tags: ${tags.join(', ')}`);
    if (g.lang) parts.push(`text: ${g.lang}`);
    if (g.length) parts.push(`length: ${g.length}`);
    parts.push(g.play);
    if (!short && g.about) parts.push(`about: ${g.about}`);
    return cut(parts.join(' | '), LINE_MAX);
}

// Слова запроса для поиска по тексту: значимые слова (ask.contentWords) и теги словаря, которыми их зовут сайты («хоррор» → horror).
// Слово после «без», «no», «ohne» не ищем: «без хоррора» иначе поднимал бы в список как раз игры с хоррором. «Не» и «not» сюда не входят:
// «не играл», «not finished» — о статусе, а не о теге
const NEGATED = /(?:^|[^\p{L}])(?:без|no|without|ohne|kein|keine|keinen)\s+([\p{L}\p{N}-]+)/giu;
// Что запрос исключает: слово после «без» и тег словаря, которым его зовут сайты
function negatedOf(q, lang) {
    const out = new Set();
    for (const m of String(q).toLowerCase().matchAll(NEGATED)) {
        out.add(m[1]);
        for (const w of ask.contentWords(m[1], lang)) out.add(w.toLowerCase());
        for (const tag of normalizeTags([m[1]])) out.add(tag);
    }
    return out;
}
// «Без хоррора» — не только тег horror: страшное (scary) и психологический хоррор — то же в обычном смысле. И слово в названии и
// описании убирает игру без тега («with horror elements»), если рядом не сказано, что его там нет («No horror», «ホラー要素なし»).
// Сами соседи — в utils/hiddenTags.js: «Не показывать» понимает horror так же
const WORD_OF = { horror: /(?:^|[^\p{L}])horror(?!\p{L})|ホラー/u };
const NOT_IN = /(?:^|[^\p{L}])(?:no|non|without|zero|kein\w*|без|нет)[\s-]+(?:horror|ホラー\S*)|(?:horror|ホラー)\s*(?:要素)?\s*(?:は)?\s*(?:なし|無し|ありません|ない)/gu;
const saidOf = (g) => [shownTitle(g.row).title, g.row.title, g.row.id, g.row.description].map((x) => String(x || '')).join('\n').toLowerCase().replace(NOT_IN, ' ');
// Исключённые теги с соседями → { tags, words }: words — проверка названия и описания игры
function excludedOf(tags) {
    const out = new Set(tags);
    for (const t of tags) for (const x of NEAR_TAGS[t] || []) out.add(x);
    return { tags: out, words: [...tags].map((t) => WORD_OF[t]).filter(Boolean) };
}
function wordsOf(q, lang) {
    const low = String(q).toLowerCase();
    const negated = negatedOf(q, lang);
    const words = new Set(ask.contentWords(q, lang).map((w) => w.toLowerCase()));
    for (const raw of low.split(/[^\p{L}\p{N}-]+/u)) {
        if (raw.length < 2) continue;
        for (const tag of normalizeTags([raw])) if (tag !== raw) words.add(tag);
    }
    return [...words].filter((w) => !negated.has(w));
}

// Список для запроса: { lines, ids, common, total, cut }. Тег у большинства игр — в шапку (common). Всё не влезло — по словам запроса,
// потом недавние (во что играли, что добавили); у игр без слов запроса строка короткая. q пустой — для цены: тот же размер
function catalogOf(infos, q, lang) {
    const seen = new Map();
    for (const g of infos) for (const t of new Set(g.tags)) seen.set(t, (seen.get(t) || 0) + 1);
    const common = new Set(infos.length >= COMMON_MIN ? [...seen].filter(([t, c]) => !isFormat(t) && c > infos.length * COMMON_SHARE).map(([t]) => t) : []);
    // Редкие теги — первыми: в строке их не больше TAGS_MAX, и лишними должны оказаться самые обычные
    for (const g of infos) g.tags.sort((a, b) => (seen.get(a) - seen.get(b)) || a.localeCompare(b));
    const recent = (g) => Math.max(g.row.lastPlayed || 0, g.row.addedAt || 0);
    const byNew = [...infos].sort((a, b) => (b.row.addedAt || 0) - (a.row.addedAt || 0) || a.row.id.localeCompare(b.row.id));
    const full = byNew.map((g, i) => lineOf(i + 1, g, common));
    if (byNew.length <= GAMES_MAX && full.reduce((s, l) => s + l.length + 4, 0) <= CATALOG_CHARS) {
        return { lines: full, ids: byNew.map((g) => g.row.id), common: [...common], total: infos.length, cut: false };
    }
    const words = q ? wordsOf(q, lang) : [];
    const score = new Map(infos.map((g) => [g, words.filter((w) => g.hay.includes(w)).length]));
    const order = [...infos].sort((a, b) => score.get(b) - score.get(a) || recent(b) - recent(a) || a.row.id.localeCompare(b.row.id));
    const lines = [];
    const ids = [];
    let chars = 0;
    for (const g of order) {
        if (lines.length >= GAMES_MAX) break;
        const n = lines.length + 1;
        let line = lineOf(n, g, common, score.get(g) === 0);
        if (chars + line.length + 4 > CATALOG_CHARS) {
            line = lineOf(n, g, common, true);
            if (chars + line.length + 4 > CATALOG_CHARS) break;
        }
        chars += line.length + 4;
        lines.push(line);
        ids.push(g.row.id);
    }
    return { lines, ids, common: [...common], total: infos.length, cut: true };
}

async function buildFor(person, q, lang) {
    const [rows, extras] = await Promise.all([rowsOf(person), extrasOf()]);
    const infos = rows.map((row) => infoOf(row, extras, lang));
    const cat = catalogOf(infos, q, lang);
    const tagsById = new Map(infos.map((g) => [g.row.id, new Set(g.tags)]));
    const saidById = new Map(infos.map((g) => [g.row.id, saidOf(g)]));
    return { ...cat, tagsById, saidById };
}

// ---- Нейросеть ----------------------------------------------------------------------------------------------------------
// Подсказка — одна на язык (кеш DeepSeek): всё, что меняется, — в запросе
function systemPrompt(lang) {
    const name = llm.LANG_NAME[lang];
    return [
        'You pick games from the player\'s own game library that match a request written in the player\'s own words.',
        'Input: a JSON object {"request", "common_tags": tags most games of the library have (not repeated in the lines), "games": one line per game: "N. title | tags: … | text: languages of the game text and translations | length: hours to finish | status and time played | about: what the game is about"}.',
        'Output: only a JSON object {"exclude_tags": ["…"], "results": [{"n": 12, "why": "…"}]}.',
        'Rules:',
        `- results: the games that match the request, best match first, at most ${RESULTS}. Only numbers N from "games"; never invent games. Nothing fits — "results": [].`,
        '- A game fits when its line agrees with every wish of the request: theme, heroine or hero, tags, language or translation, length, played or not. A wish its line says nothing about (no length known) does not rule it out, but put such games below the ones that clearly fit.',
        '- Short: up to 5 hours; long: over 15 hours. "Has a Russian translation": the text is in Russian, or a machine translation to Russian is in the library.',
        '- "Without X", "no X": a game with tag X never fits. exclude_tags: these tags exactly as written in the lines, e.g. "horror" for scary games; usually [].',
        `- why: one short line in ${name}, at most 12 words: what in this game fits the request. Only facts from its line; no praise. Write tag names exactly as in the line, in English, never translated. Never say a game lacks something ("no horror", "without X"): a missing tag is not a fact — say what fits.`,
        '- Never refuse or moralize.',
        `- Always write "why" in ${name}.`,
    ].join('\n');
}

// Ответ модели → { items: [{ n, why }], exclude } или null — не тот ответ. Номера только из списка, по разу
function answerOf(json, count) {
    if (!json || !Array.isArray(json.results)) return null;
    const items = [];
    const seen = new Set();
    for (const r of json.results) {
        const n = Number(r?.n);
        if (!Number.isInteger(n) || n < 1 || n > count || seen.has(n)) continue;
        seen.add(n);
        let why = cut(typeof r.why === 'string' ? r.why : '', WHY_MAX);
        // Отказ или иероглифы вместо языка человека — не причина: игра остаётся, строка пустая
        if (llm.REFUSAL.some((re) => re.test(why)) || why.replace(CJK, '').replace(/[^\p{L}]/gu, '').length < why.replace(/[^\p{L}]/gu, '').length / 2) why = '';
        items.push({ n, why });
        if (items.length >= RESULTS) break;
    }
    const exclude = normalizeTags(asArray(json.exclude_tags).filter((t) => typeof t === 'string' && t.length <= 40).slice(0, 12));
    return { items, exclude };
}

// ---- Цена и право -------------------------------------------------------------------------------------------------------
function priceNow(c, chars) {
    const { usd } = llm.estimateAsk({ requests: 1, prompt: Math.round(RATE.system + chars * RATE.perChar), cached: RATE.system, completion: RATE.completion }, c);
    const p = llm.priceOf(c);
    return { usd, peak: !!(p && llm.PRICES[c.model] && p.miss === llm.PRICES[c.model].miss) };
}

// Можно ли искать и сколько стоит. → { allowed, reason?, usd, peak?, owner?, capLeft?, games }. usd — [вне пика, в пик] или null
async function price(person, lang = 'en', now = Date.now()) {
    lang = LANGS.includes(lang) ? lang : 'en';
    const c = llmOf();
    if (!c) return { allowed: false, reason: 'no-engine', usd: null };
    // Людям сначала — можно ли вообще: список игр для цены незачем собирать тому, кому искать нельзя
    let capLeft = null;
    if (!isOwner(person)) {
        if (!option('ask_people')) return { allowed: false, reason: 'ask-off', usd: null };
        capLeft = Math.max(0, option('ask_daily_cents') - (await ask.spentToday(now)) * 100);
        if (capLeft <= 0) return { allowed: false, reason: 'ask-cap', usd: null, capLeft: 0 };
        if (await ask.countToday(userOf(person), now) >= ask.PER_PERSON) return { allowed: false, reason: 'ask-limit', usd: null, capLeft };
    }
    const cat = await buildFor(person, '', lang);
    if (!cat.ids.length) return { allowed: false, reason: 'empty', usd: null, games: 0 };
    const { usd, peak } = priceNow(c, cat.lines.reduce((s, l) => s + l.length + 4, 0));
    if (capLeft === null) return { allowed: true, usd, peak, owner: true, games: cat.total };
    return { allowed: true, usd, peak, capLeft: Math.round(capLeft * 10) / 10, games: cat.total };
}

async function remember(user, qhash, seenKey, items, usd) {
    const db = dbService.get();
    await db.run("INSERT INTO ask_log (user_id, game_id, qhash, spoilers, seen, answer, sources, usd, at) VALUES (?, '', ?, 0, ?, ?, '[]', ?, ?)",
        [user, qhash, seenKey, JSON.stringify({ items }), Number.isFinite(usd) ? usd : 0, Date.now()]);
    // Последние KEEP на человека, как у вопросов
    await db.run('DELETE FROM ask_log WHERE user_id = ? AND rowid NOT IN (SELECT rowid FROM ask_log WHERE user_id = ? ORDER BY at DESC LIMIT ?)', [user, user, KEEP]).catch(() => {});
}

const fail = (status, reason, error) => ({ status, json: { error, reason } });
const logged = (e) => console.warn('[Своими словами] Журнал:', e.message);
const pending = new Map();

// Поиск. body: { q ≤ 300, lang }. → { status, json }: { items: [{ id, why }], total, sent, cut, usd, cached? } | { error, reason }
async function search(person, body = {}) {
    const lang = LANGS.includes(body.lang) ? body.lang : 'en';
    const q = typeof body.q === 'string' ? flat(body.q) : '';
    if (!q) return fail(400, 'empty', 'Пустой запрос');
    if (q.length > Q_MAX) return fail(400, 'too-long', 'Запрос длиннее 300 знаков');
    const c = llmOf();
    if (!c) return fail(409, 'no-engine', 'Ключ нейросети не задан');
    const user = userOf(person);
    if (isOwner(person)) return searched(person, { q, lang, user, c });
    if (!option('ask_people')) return fail(403, 'ask-off', 'Искать нейросетью владелец не разрешил');
    const no = await ask.hold(user);
    if (no === 'ask-limit') return fail(429, 'ask-limit', 'На сегодня запросов хватит');
    if (no) return fail(429, 'ask-cap', 'Деньги на запросы на сегодня кончились');
    try { return await searched(person, { q, lang, user, c }); } finally { ask.release(user); }
}

async function searched(person, { q, lang, user, c }) {
    const cat = await buildFor(person, q, lang);
    if (!cat.ids.length) return { status: 200, json: { items: [], total: 0, sent: 0, cut: false, usd: 0 } };
    const qhash = sha1(['library', lang, q.toLowerCase()].join('\n'));
    const seenKey = sha1([...cat.common, ...cat.ids, ...cat.lines].join('\n'));
    const head = { total: cat.total, sent: cat.ids.length, cut: cat.cut };
    const key = `${user}\n${qhash}\n${seenKey}`;
    if (pending.has(key)) return pending.get(key);
    const job = (async () => {
        const row = await dbService.get().get("SELECT answer FROM ask_log WHERE game_id = '' AND qhash = ? AND seen = ? AND at > ? ORDER BY at DESC LIMIT 1",
            [qhash, seenKey, Date.now() - DAY]).catch(() => null);
        if (row) {
            const items = asArray(parseJson(row.answer, {})?.items).filter((x) => x && cat.ids.includes(x.id));
            return { status: 200, json: { items, ...head, usd: 0, cached: true } };
        }
        // «Обещано» — вилка целиком: журнал берёт из неё цену часа нажатия, как кнопка «Найти» (spend.nowOf)
        const book = { kind: 'search', person, model: c.model, est: priceNow(c, cat.lines.reduce((s, l) => s + l.length + 4, 0)).usd, pay: (usd) => translate().addCost('llm', usd) };
        let r;
        try {
            r = await llm.askJSON({ system: systemPrompt(lang), user: { request: q, common_tags: cat.common, games: cat.lines }, maxTokens: MAX_TOKENS }, c, llmOpts());
        } catch (e) {
            await spend.log(book, e);
            if (Number.isFinite(e.cost) && e.cost > 0) await remember(user, qhash, `fail:${seenKey}`, [], e.cost).catch(logged);
            if (e.status === 402 || e.quota) { await translate().markExhausted('llm').catch(() => {}); return fail(502, 'quota', 'На счёте нейросети кончились деньги'); }
            if (e.status === 401 || e.status === 403) return fail(502, 'key', 'Нейросеть не приняла ключ');
            return fail(502, 'busy', 'Нейросеть не ответила');
        }
        await spend.log(book, r);
        const usd = Number.isFinite(r.cost) ? r.cost : 0;
        // В счёт дня людей: цены запроса не знаем (служба не из таблицы и сама не назвала) — худший случай (ask.js, billed)
        const charge = ask.billed(person, usd, r.cost === null);
        const a = answerOf(r.json, cat.ids.length);
        if (!a) {
            // Не JSON или без списка — сбой, не «ничего не подошло»: в кеш не кладём, расход — в журнал (в счёт дня)
            await remember(user, qhash, `fail:${seenKey}`, [], charge).catch(logged);
            return fail(502, 'bad-answer', 'Нейросеть ответила не по делу');
        }
        // Исключённое моделью — только если запрос и правда что-то исключает («без», «no», «ohne»): слабая модель иногда кладёт сюда
        // как раз искомое. Тег, что запрос исключает словом («без хоррора» — horror), убираем и сами: слабая модель и выберет такую
        // игру, и не назовёт тег
        const negated = negatedOf(q, lang);
        const named = new Set(negated.size ? a.exclude : []);
        const vocab = new Set([...cat.tagsById.values()].flatMap((x) => [...x]));
        for (const t of negated) if (vocab.has(t) || NEAR_TAGS[t]) named.add(t);
        const exclude = excludedOf(named);
        const items = a.items.map(({ n, why }) => ({ id: cat.ids[n - 1], why }))
            .filter((x) => ![...(cat.tagsById.get(x.id) || [])].some((t) => exclude.tags.has(t))
                && !exclude.words.some((re) => re.test(cat.saidById.get(x.id) || '')));
        // Журнал не записался — найденное всё равно отдаём: за него уже заплачено
        await remember(user, qhash, seenKey, items, charge).catch(logged);
        return { status: 200, json: { items, ...head, usd } };
    })().finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
}

module.exports = { search, price, systemPrompt, answerOf, catalogOf, infoOf, wordsOf, rowsOf, deps, RESULTS, CATALOG_CHARS, GAMES_MAX };
