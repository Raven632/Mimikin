// Перевод нейросетью: DeepSeek и любая служба с API как у OpenAI (OpenRouter, Ollama, LM Studio). Здесь — разбор строки из
// «Настроек» (utils/secrets.js, llm), проверка ключа при сохранении, сам перевод кусков (translateLLM), цена DeepSeek (costOf,
// estimateOf) и остаток на счёте (balanceOf).
// Строка — голый ключ DeepSeek («sk-…»): адрес и модель — их, дешёвая deepseek-flash (api-docs.deepseek.com).
// Иначе «адрес модель [ключ]» через пробел, в базе — через «|», как у LibreTranslate: своей модели на Ollama ключ не нужен
const { restore, numbersBack, sounds, FLOW } = require('../utils/gametext.js');
const { defaultHonorifics, defaultPacks } = require('../utils/terms.js');
const { decodeEntities } = require('../utils/html.js');
const { strayLatin } = require('../utils/tlcheck.js');

const DEEPSEEK = { base: 'https://api.deepseek.com', model: 'deepseek-flash' };
const CHECK_MS = 10000;

// → { base, model, key } или null — не разобрать
function llmConfig(value) {
    const parts = String(value || '').split(/[\s|]+/).filter(Boolean);
    if (!parts.length) return null;
    if (!/^https?:\/\//i.test(parts[0])) return parts.length === 1 ? { ...DEEPSEEK, key: parts[0] } : null;
    if (parts.length < 2 || parts.length > 3) return null;
    return { base: parts[0].replace(/\/+$/, ''), model: parts[1], key: parts[2] || '' };
}

// Проверка при сохранении: список моделей службы с этим ключом. { ok } или null — служба не ответила: сохраним без
// проверки, как у остальных служб. 404 — по адресу нет такой службы: чаще всего забыт «/v1» в конце (Ollama, LM Studio)
async function check(value, { timeout = CHECK_MS } = {}) {
    const c = llmConfig(value);
    if (!c) return { ok: false };
    let res;
    try {
        res = await fetch(`${c.base}/models`, { headers: c.key ? { Authorization: `Bearer ${c.key}` } : {}, signal: AbortSignal.timeout(timeout) });
        await res.text().catch(() => '');
    } catch {
        return null;
    }
    const host = new URL(c.base).host;
    if (res.ok) return { ok: true };
    if (res.status === 401 || res.status === 403) return { ok: false, message: `${host} не принял ключ (ответ ${res.status}): скопируйте его заново, целиком` };
    if (res.status === 404) return { ok: false, message: `По адресу ${c.base} нет такой службы: проверьте адрес — у Ollama и LM Studio он кончается на /v1` };
    return null;
}

// Имя службы для окна игры: DeepSeek — по адресу; у другой службы имени не знаем — окно пишет «Нейросеть»
const isDeepSeek = (base) => { try { return /(^|\.)deepseek\.com$/i.test(new URL(base).hostname); } catch { return false; } };
const isOpenRouter = (base) => { try { return /(^|\.)openrouter\.ai$/i.test(new URL(base).hostname); } catch { return false; } };
const titleOf = (c) => (c && isDeepSeek(c.base) ? 'DeepSeek' : '');
// Своя модель на этой машине или в домашней сети (Ollama, llama.cpp, LM Studio): localhost, имя без точки (служба Docker), .local /
// .lan / .internal, частные адреса. Платных служб по таким адресам не бывает — запрос к ней стоит 0, а не «цены не знаем»
const isLocal = (base) => {
    try {
        const h = new URL(base).hostname.toLowerCase().replace(/^\[|\]$/g, '');
        if (h.includes(':')) return h === '::1' || /^f[cd]|^fe[89ab]/.test(h);
        const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
        if (ip) {
            const [x, y] = [Number(ip[1]), Number(ip[2])];
            return x === 127 || x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254) || (x === 100 && y >= 64 && y <= 127);
        }
        return !h.includes('.') || /\.(localhost|local|lan|internal|home\.arpa)$/.test(h);
    } catch { return false; }
};

// ---- Цена и счёт --------------------------------------------------------------------------------------------------
// Цены DeepSeek, $ за 1 млн токенов: запрос из кеша (hit), мимо кеша (miss), ответ (out). Страница «Models & Pricing»
// (api-docs.deepseek.com/quick_start/pricing), прочитана 2026-11-07. Это цены часов пик: 01–04 и 06–10 UTC с понедельника по
// пятницу; в остальное время, в выходные и праздники Китая — вдвое дешевле (праздники не считаем: выйдет дороже, а не дешевле)
const PRICES_READ = '2026-11-07';
const PRICES = {
    'deepseek-flash': { hit: 0.006, miss: 0.30, out: 1.20 },
    'deepseek-v4-pro': { hit: 0.044, miss: 1.32, out: 3.96 },
};
const PEAK_HOURS = new Set([1, 2, 3, 6, 7, 8, 9]);
const peakAt = (at) => { const d = new Date(at); return d.getUTCDay() >= 1 && d.getUTCDay() <= 5 && PEAK_HOURS.has(d.getUTCHours()); };
// Цена модели в этот час или null — не DeepSeek или модель не из таблицы: сколько стоит, не знаем
function priceOf(c, at = Date.now()) {
    const p = c && isDeepSeek(c.base) ? PRICES[c.model] : null;
    if (!p) return null;
    const k = peakAt(at) ? 1 : 0.5;
    return { hit: p.hit * k, miss: p.miss * k, out: p.out * k };
}
// usage translateLLM ({ prompt, completion, cached }) → $ или null
function costOf(usage, c, at = Date.now()) {
    const p = priceOf(c, at);
    if (!p || !usage) return null;
    const hit = usage.cached || 0;
    return (hit * p.hit + Math.max(0, (usage.prompt || 0) - hit) * p.miss + (usage.completion || 0) * p.out) / 1e6;
}

// Сколько выйдет перевод: знаки оригинала → токены → $ и время. Замер на наборе оценки без «размышления»
// (2026-11-07): 2,63 токена запроса мимо кеша и 0,99 токена ответа на знак, ≈ 630 токенов системной подсказки из кеша на запрос,
// ≈ 600 знаков в запросе (пачка — 30 кусков), запрос ≈ 0,7 с + 6 мс на токен ответа, два сразу. Имена из слов игры — с размышлением,
// одной пачкой (WORDS): 6–15 токенов ответа на знак (Copper Field, Slate Harbor, Hollow Spire; берём 12), до 1 200 знаков
// в запросе. chars — все знаки, words — из них имена с размышлением. Короткие формы названий (shortenLLM) — short названий: ≈ 25 токенов
// запроса и 11 ответа на название с JSON вокруг, подсказка ≈ 300 токенов из кеша на пачку (SHORT_BATCH).
// → { usd: [вне пика, в пик] или null (цены не знаем), sec }
const RATE = { miss: 2.63, out: 0.99, think: 12, hit: 630, chars: 600, wordChars: 1200, sec: 0.7, perToken: 0.006, parallel: 2, shortIn: 25, shortOut: 11, shortHit: 300 };
function estimateOf({ chars = 0, words = 0, short = 0 } = {}, c = null) {
    const lines = Math.max(0, chars - words);
    const shortAsks = Math.ceil(short / SHORT_BATCH);
    const requests = Math.ceil(lines / RATE.chars) + Math.ceil(words / RATE.wordChars) + shortAsks;
    const hit = (requests - shortAsks) * RATE.hit + shortAsks * RATE.shortHit;
    const usage = { prompt: Math.round(chars * RATE.miss + short * RATE.shortIn + hit), cached: hit, completion: Math.round(lines * RATE.out + words * RATE.think + short * RATE.shortOut) };
    const p = c && isDeepSeek(c.base) ? PRICES[c.model] : null;
    const at = (k) => (usage.cached * p.hit + (usage.prompt - usage.cached) * p.miss + usage.completion * p.out) * k / 1e6;
    const sec = (requests * RATE.sec + usage.completion * RATE.perToken) / RATE.parallel;
    return { usd: p ? [at(0.5), at(1)] : null, sec: Math.round(sec) };
}

// Остаток на счёте DeepSeek (GET /user/balance, бесплатно): { ok: true, available, total, currency } или null — другая служба
// (у неё такого адреса нет), не ответила или ответ не тот. total — по валюте счёта (USD или CNY)
async function balanceOf(c, { timeout = CHECK_MS, fetch = globalThis.fetch } = {}) {
    if (!c) return null;
    try {
        const res = await fetch(`${c.base}/user/balance`, { headers: c.key ? { Authorization: `Bearer ${c.key}` } : {}, signal: AbortSignal.timeout(timeout) });
        const j = await res.json().catch(() => null);
        const infos = Array.isArray(j?.balance_infos) ? j.balance_infos : null;
        if (!res.ok || !infos || typeof j.is_available !== 'boolean') return null;
        const main = infos.find((b) => b.currency === 'USD') || infos[0] || {};
        return { ok: true, available: j.is_available, total: Number(main.total_balance) || 0, currency: String(main.currency || 'USD') };
    } catch {
        return null;
    }
}

// ---- Перевод ----------------------------------------------------------------------------------------------------
// Куски — те же, что уходят DeepL (planRequests в services/translate.js): коды игры — метки <x i="N"/>, цвет и окно имени —
// пары <c i="N">…</c>, невидимый FLOW — «строка продолжается». Модель видит сцену целиком (одна пачка — одна карта или
// событие по порядку игры) и отвечает JSON «номер → перевод». Ответ проверяется как у DeepL: метки целы, японского не
// осталось, не зациклился; негодный кусок — ещё раз один, второй раз не вышел — в failed (строка останется оригиналом).
// Ответ в out — с метками, как у DeepL: строку игры из него собирает readAnswer

// Запрос к модели дольше DeepL: ответ пишется словами, 30 кусков — до минуты у медленной службы. С «размышлением» (волна слов)
// ответ — до 32 тыс. токенов (WORDS.maxTokens): у медленной службы это дольше 120 с, а оборванный по таймауту ответ оплачен
const REQUEST_MS = 120 * 1000;
const THINK_MS = 300 * 1000;
// Пачка: столько кусков и знаков оригинала. Ответ по-русски в 2–3 раза длиннее японского, а DeepSeek по умолчанию пишет
// до 4 тыс. токенов — с запасом под JSON
const BATCH = { pieces: 30, chars: 2500 };
// Имена из волны «Слова игры» — с «размышлением»: без него ポン太 выходит «Понфуто», ポルル — «Поруру», и это имя потом
// во всей игре. Все имена игры — по возможности одной пачкой (translate.js, nameWave): пачки по 15 слов решали написание каждая сама
// (セイベル «Сейбл» и «Сейбел»). Большая пачка и думает меньше на слово: Copper Field 117 имён — 4,1 тыс.
// токенов и 22 с, Hollow Spire 200 — 9,7 тыс. и 55 с (≈ 50 токенов на имя, 145–190 токенов в секунду). 250 имён — ≈ 12 тыс.
// токенов и минута с небольшим: вдвое ниже потолка ответа и вчетверо — THINK_MS. maxTokens — только DeepSeek (translate.js, llm):
// другая служба на max_tokens выше своего потолка (8–16 тыс.) отвечает 400, и волна имён не шла бы совсем
const WORDS = { batch: { pieces: 250, chars: 1200 }, maxTokens: 32768 };
// 429 и 5xx: паузы перед повторами (Retry-After службы — не дольше WAIT_MAX); кончились — ошибка, ход перевода решает сам.
// Таймаут и обрыв связи — один повтор: ответ, что не дочитали, служба, скорее всего, уже посчитала, а дальше пачку повторяет
// ход перевода (translateGame, с паузами) — и уже без готовых кусков (e.partial). Три повтора здесь на три его — до 16 оплаченных
// запросов на пачку. Пачка с «размышлением» по таймауту здесь не повторяется: та же пачка думала бы столько же, а ход перевода
// делит её пополам
const BACKOFF_MS = [5000, 20000, 60000];
const NET_RETRIES = 1;
const WAIT_MAX = 60 * 1000;
const PARALLEL = 2;
// В подсказке — только имена из кусков пачки: весь список имён игры в каждом запросе — тысячи лишних токенов
const GLOSSARY_MAX = 80;
// Ни одного годного ответа за столько запросов подряд — служба не умеет так (не JSON, модель не та): дальше не тратим
const BREAKER = 10;
const LANG_NAME = { en: 'English', ru: 'Russian', de: 'German', ja: 'Japanese', zh: 'Chinese' };
const TITLES = { en: ['Lady', 'Lord'], ru: ['госпожа', 'господин'], de: ['Frau', 'Herr'] };
const GENDER_WORD = { f: 'female', m: 'male', female: 'female', male: 'male' };
// Службы, что отказали на response_format (LM Studio и старые сборки): дальше без него, ответ ищем в тексте
const NO_JSON_MODE = new Set();

const TAG = /<\/?[xc]\b[^<>]*>/g;
const wordsOf = (s) => String(s).replace(TAG, '');
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.min(Math.max(0, ms), WAIT_MAX)));

// Отказ модели вместо перевода. Только слова помощника («help with», «translate», «content policy»): «I can't…» и «I'm sorry»
// сами по себе — обычные реплики игры
const REFUSAL = [
    /\bI(?:'m| am) (?:sorry|afraid),? but I (?:can(?:'|no)t|cannot|won't|will not|am unable|'m unable|am not able)/i,
    /\bI (?:can(?:'|no)t|cannot|won't|will not|am unable to|'m unable to|am not able to) (?:help (?:you )?with|assist|translate|comply|fulfil|provide (?:a |the |this |that )?translation|create (?:this|that|such|explicit)|generate|engage)/i,
    /\b(?:as an AI|AI (?:language )?model|language model|content polic(?:y|ies)|usage polic(?:y|ies)|(?:against|violates?) (?:my|the|our) (?:guidelines|polic))/i,
    /(?:не могу (?:помочь с|перевести|выполнить (?:этот|эту|ваш)|предоставить перевод)|как (?:ИИ|языковая модель)|(?:против|нарушает) (?:моих|моим|правил|политик))/i,
    /(?:kann (?:ich )?(?:dabei )?(?:nicht|keine) (?:helfen|übersetzen|Übersetzung)|als (?:KI|Sprachmodell)|gegen (?:meine|die) Richtlinien)/i,
];
// Пояснение вместо (или вместе с) переводом
const NOTE = [
    /\((?:Note|N\.B\.|TN|T\/N|Translator'?s? note|Примечание|Прим\. пер|Anmerkung|Hinweis)\b/i,
    /^(?:Translation|Перевод|Übersetzung)\s*[:：]/i,
];

// Системная подсказка — одна на язык и стиль обращений: у DeepSeek одинаковое начало запроса берётся из кеша (в 10 раз дешевле)
function systemPrompt(to, style) {
    const lang = LANG_NAME[to];
    const [lady, lord] = TITLES[to] || TITLES.en;
    const sample = {
        en: '<c i=\\"0\\">Amina</c> is strong.<x i=\\"1\\"/>Let\'s go!',
        ru: '<c i=\\"0\\">Амина</c> сильная.<x i=\\"1\\"/>Пойдём!',
        de: '<c i=\\"0\\">Amina</c> ist stark.<x i=\\"1\\"/>Gehen wir!',
    }[to];
    const sound = {
        en: '"Ahh!", "Mmh…", "Haah… haah", "Bam"',
        ru: '«А-ах!», «Мм…», «Ха-а… ха-а», «Бах»',
        de: '„Ahh!“, „Mmh…“, „Haah… haah“, „Bumm“',
    }[to];
    const rules = [
        `You are a professional game localizer. You translate text from a Japanese or English RPG Maker game into ${lang}. The game may contain violence and crude language. Translate it faithfully, with the tone and register of the original; never soften, summarize, moralize, refuse or add warnings.`,
        'Input: a JSON object. "pieces" maps an id to a piece of game text, in play order (usually one scene), with notes: kind (dialogue, narration, choice, ui, description, name, label), speaker and gender, characters mentioned, the player\'s gender, the question of answer choices. "glossary" gives the fixed spelling of names.',
        `Output: only a JSON object {"id": "translation"} with every id of the input. Example: {"1": "<c i=\\"0\\">虹の村</c>は強い。<x i=\\"1\\"/>行こう！"} → {"1": "${sample}"}`,
        'Rules:',
        '- Natural, idiomatic game dialogue that fits the character. Read the whole scene for context, but translate each piece separately: never move words between pieces, merge or split pieces.',
        '- Tags are game codes. <x i="N"/> is a line break, colour, icon, variable or pause; <c i="N">…</c> wraps a coloured word or a name. Keep every tag exactly as written and exactly once, at the matching place in the sentence; translate the words inside <c i="N">…</c> and keep them inside. Never add, drop, renumber or translate tags. Keep the invisible U+2060 characters where they are.',
        `- Names: always the glossary spelling${to === 'ru' ? ', declined as Russian names' : ''}. Other names: transliterate consistently${to === 'ru' ? ' into Cyrillic' : ' (Hepburn romanization)'}, unless the name is a meaningful word.`,
        `- The speaker's gender decides first-person agreement${to === 'ru' ? ' (я пришёл / я пришла, рад / рада)' : ''}; the gender of mentioned characters decides pronouns. No speaker: narration or the player character.`,
        ...(to === 'ru' ? ['- ты or вы by register: casual speech (だ, ぜ, お前, 俺), friends, family, lovers, rivals, enemies, children and monsters — ты; polite speech (です, ます, ございます), shop staff, servants, guards, strangers, superiors and nobility — вы. Keep the same choice between the same two characters.'] : []),
        ...(to === 'de' ? ['- du or Sie by register: casual speech (だ, ぜ, お前, 俺), friends, family, lovers, rivals, enemies, children and monsters — du; polite speech (です, ます, ございます), shop staff, servants, guards, strangers, superiors and nobility — Sie. Keep the same choice between the same two characters.'] : []),
        style === 'keep'
            ? `- Keep Japanese honorifics after names with a hyphen: ${to === 'ru' ? 'Амина-сан, Амина-тян, Амина-кун, Амина-сама' : 'Amina-san, Amina-chan, Amina-kun, Amina-sama'}.`
            : `- Drop the honorifics -san, -chan, -kun and -tan after names (just the name). -sama and -dono: "${lady} Name" or "${lord} Name" where respect matters, otherwise the bare name. Translate 先輩, 先生 and family words (お兄ちゃん, お姉さん) by meaning.`,
        `- Gasps, cries, breathing and sound effects (あっ, んっ, はぁはぁ, ドン) stay sounds in ${lang}: ${sound}. Never replace such a sound with a word like "Sigh" or "Hmm".`,
        '- Keep ♥, ♪, numbers and the punctuation style (…, !?). Short pieces (ui, choice, name, label) stay short.',
        `- Only the ${lang} translation: no notes, comments, romanization or original text. No ${to === 'en' ? 'Japanese' : 'Japanese or English'} words may remain.`,
    ];
    return rules.join('\n');
}

// Подсказка к куску: строка (как подсказка DeepL, contextOf) — как есть; объект { kind, speaker, gender, mentioned, player,
// question, message } — полями. Пол — 'f' | 'm'
const who = (x) => {
    if (!x) return '';
    if (typeof x === 'string') return x;
    const g = GENDER_WORD[x.gender];
    return x.name ? `${x.name}${g ? ` (${g})` : ''}` : '';
};
function notesOf(hint) {
    if (!hint) return {};
    if (typeof hint === 'string') return { note: hint };
    const n = {};
    if (hint.kind) n.kind = String(hint.kind);
    const speaker = who(typeof hint.speaker === 'object' ? hint.speaker : { name: hint.speaker, gender: hint.gender });
    if (speaker) n.speaker = speaker;
    const seen = [].concat(hint.mentioned || []).map(who).filter(Boolean);
    if (seen.length) n.mentioned = seen.join(', ');
    for (const k of ['question', 'message', 'note']) if (hint[k]) n[k] = String(hint[k]);
    return n;
}
const playerOf = (hint) => (hint && typeof hint === 'object' ? GENDER_WORD[hint.player] || '' : '');

// Имена игры: пары [оригинал, перевод] (glossaryEntries), Map или объект
function namesOf(names) {
    if (!names) return [];
    const list = names instanceof Map ? [...names] : Array.isArray(names) ? names : Object.entries(names);
    return list.map((x) => (Array.isArray(x) ? x : [x?.src, x?.text])).filter(([a, b]) => a && b).map(([a, b]) => [String(a), String(b)]);
}

// Текст запроса: что переводить, имена, что встретились в пачке, и куски с подсказками. Пол игрока, одинаковый у всех
// кусков, — один раз сверху
function userMessage(batch, o) {
    const players = new Set(batch.map((p) => playerOf(p.hint)));
    const player = players.size === 1 ? [...players][0] : '';
    const hay = batch.map((p) => `${p.text}\n${typeof p.hint === 'string' ? p.hint : JSON.stringify(p.hint || {})}`).join('\n');
    const glossary = o.names.filter(([a]) => hay.includes(a)).slice(0, GLOSSARY_MAX);
    const pieces = {};
    batch.forEach((p, k) => {
        const own = player ? '' : playerOf(p.hint);
        pieces[k + 1] = { text: p.text, ...notesOf(p.hint), ...(own ? { player: own } : {}) };
    });
    return JSON.stringify({
        source_language: LANG_NAME[o.from] || o.from, target_language: LANG_NAME[o.to],
        ...(player ? { player } : {}), ...(glossary.length ? { glossary: Object.fromEntries(glossary) } : {}), pieces,
    });
}

// Ответ модели → Map(номер → перевод). JSON целиком, первый объект в тексте (без response_format модель пишет вокруг
// слова, «```json»), обёртка {"translations": …} или список [{id, text}]; ответ оборван на полуслове (кончились токены) —
// целые пары «"номер": "перевод"» до обрыва. «Размышление» в тексте (<think>…</think>) — только в начале ответа: такие же слова
// внутри перевода — из текста игры, и вырезать от одного до другого — склеить два куска в один
function answersOf(content) {
    const s = String(content || '').replace(/^\s*<think>[\s\S]*?<\/think>/i, '').replace(/```(?:json)?/gi, '').trim();
    const out = new Map();
    const put = (id, v) => {
        const t = typeof v === 'string' ? v : v && typeof v === 'object' ? v.text ?? v.translation : undefined;
        if (typeof t === 'string') out.set(String(id), t);
    };
    const take = (obj) => {
        if (Array.isArray(obj)) { obj.forEach((x) => x && put(x.id, x)); return; }
        if (!obj || typeof obj !== 'object') return;
        if (!Object.keys(obj).some((k) => /^\d+$/.test(k))) {
            const inner = Object.values(obj).find((v) => v && typeof v === 'object');
            if (inner) return take(inner);
        }
        for (const [k, v] of Object.entries(obj)) put(k, v);
    };
    let obj;
    try { obj = JSON.parse(s); } catch { obj = firstObject(s); }
    take(obj);
    if (!out.size) {
        for (const m of s.matchAll(/"(\d+)"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) {
            try { out.set(m[1], JSON.parse(`"${m[2]}"`)); } catch { /* пара сломана — кусок пойдёт ещё раз */ }
        }
    }
    return out;
}

// Первый закрытый объект {…} в тексте (кавычки и экранирование учтены) или undefined
function firstObject(s) {
    const at = s.indexOf('{');
    if (at < 0) return undefined;
    let depth = 0;
    let quoted = false;
    for (let i = at; i < s.length; i++) {
        const ch = s[i];
        if (quoted) {
            if (ch === '\\') i++;
            else if (ch === '"') quoted = false;
        } else if (ch === '"') quoted = true;
        else if (ch === '{') depth++;
        else if (ch === '}' && --depth === 0) {
            try { return JSON.parse(s.slice(at, i + 1)); } catch { return undefined; }
        }
    }
    return undefined;
}

// Метки так, как их ждёт restore: модели пишут <x i='1'/>, <X i=1>, </c >
const tidy = (s) => String(s)
    .replace(/<\s*([xc])\s+i\s*=\s*['"]?(\d+)['"]?\s*(\/?)\s*>/gi, (m, t, n, slash) => (t.toLowerCase() === 'x' ? `<x i="${n}"/>` : `<c i="${n}"${slash}>`))
    .replace(/<\s*\/\s*c\s*>/gi, '</c>');

// Коды и пары куска: из planRequests (codes, pairs) или по самим меткам — для сверки ответа хватает их номеров
function shapeOf(p) {
    if (Array.isArray(p.codes)) return { codes: p.codes, pairs: p.pairs || {} };
    const codes = [];
    const pairs = {};
    for (const m of p.text.matchAll(/<x i="(\d+)"\/>/g)) codes[Number(m[1])] = `\\X[${m[1]}]`;
    for (const m of p.text.matchAll(/<c i="(\d+)">([\s\S]*?)<\/c>/g)) {
        codes[Number(m[1])] = '\\C[1]';
        pairs[m[1]] = { close: '\\C[0]', inside: [...m[2].matchAll(/<x i="(\d+)"/g)].map((x) => Number(x[1])) };
    }
    return { codes: Array.from(codes, (c, i) => c ?? `\\X[${i}]`), pairs };
}

const countOf = (s, ch) => String(s).split(ch).length - 1;

// Латиница, которую пишут нарочно: в именах игры (o.names) и в словах наборов на языке перевода (нижним регистром, как у
// «Проверки»). Наборы одни на все игры — их слова считаем один раз на язык
const LATIN_WORD = /\p{sc=Latin}+/gu;
const packLatin = new Map();
const latinOf = new WeakMap();    // опции перевода → их набор: один на вызов translateLLM
function latinAllowed(o) {
    if (latinOf.has(o)) return latinOf.get(o);
    const put = (set, v) => { for (const w of String(v || '').match(LATIN_WORD) || []) set.add(w.toLowerCase()); };
    if (!packLatin.has(o.to)) {
        const set = new Set();
        for (const pack of defaultPacks() || []) for (const term of pack.terms || []) put(set, term?.[o.to]);
        packLatin.set(o.to, set);
    }
    const set = new Set(packLatin.get(o.to));
    for (const [, t] of o.names || []) put(set, t);
    latinOf.set(o, set);
    return set;
}

// Годен ли ответ на кусок: { text } — перевод с метками, или { why }: missing, refused, note, tags, script, looped
function verdict(p, raw, o) {
    if (typeof raw !== 'string' || !raw.trim()) return { why: 'missing' };
    // Проверка — по ответу без краёв, а пробелы по краям в ответ ставим из оригинала: ими игра выравнивает строку (Copper Field:
    // «　　　   残りHPボーナス», хвост широких пробелов после реплики), модель же их обрезает или пишет свои. Так и у DeepL
    const start = p.text.trimStart();
    const lead = p.text.slice(0, p.text.length - start.length);
    const tail = start.slice(start.trimEnd().length);
    const text = tidy(raw).trim();
    const words = wordsOf(text);
    const source = wordsOf(p.text);
    if (REFUSAL.some((re) => re.test(words) && !re.test(source))) return { why: 'refused' };
    if (NOTE.some((re) => re.test(words) && !re.test(source))) return { why: 'note' };
    // Метки — тем же restore, что и у DeepL (readAnswer): каждая ровно раз, пары целые и с текстом внутри; числа шаблона на месте
    const { codes, pairs } = shapeOf(p);
    let back = restore(decodeEntities(text).replace(/&lt;/g, '<').replace(/&gt;/g, '>'), codes, pairs);
    if (back !== null && p.nt) back = numbersBack(back, p.nt);
    if (back === null || countOf(text, FLOW) !== countOf(p.text, FLOW)) return { why: 'tags' };
    // Оригинал остался: японский в переводе, латиница без кириллицы в русском, кириллица в английском и немецком, английская
    // фраза от трёх слов без перемен. Кроме перевода на английский: английская вставка в японской игре («You should have
    // a rod!») уже на нужном языке, и ответ без перемен — верный
    const cyr = /\p{sc=Cyrillic}/u;
    const same = o.from !== o.to && o.to !== 'en' && words.trim() === source.trim() && /[A-Za-z]/.test(source) && source.trim().split(/\s+/).length >= 3;
    if (CJK.test(words) || same || (o.to === 'ru' ? /[A-Za-z]{3,}/.test(words) && !cyr.test(words) : cyr.test(words) && !cyr.test(source))) return { why: 'script' };
    // Русский ответ с английским словом внутри («Внизу живота inexplicably зудит», «Если будет chance…» — 2 из 4 006 строк
    // китайской игры): в оригинале латиницы нет — модель оставила слово своего черновика. Отбор — как у «Проверки» (latin)
    if (strayLatin(source, decodeEntities(words), o.to, latinAllowed(o)).length) return { why: 'script' };
    if (sounds().looped(p.src ?? p.text, back)) return { why: 'looped' };
    return { text: lead + text + tail };
}

// OpenRouter: многие модели там «размышляют», если не сказать иначе (DeepSeek V4, Claude Haiku, Gemini), — платим за это, а
// ответу JSON с потолком 600 токенов ничего не остаётся (пустой ответ, finish_reason length). Выключаем полем reasoning, как
// thinking у DeepSeek. Где размышление обязательно (GLM, GPT-5), служба отвечает 400 на «none» — тогда «low», потом без поля;
// ступень запоминаем на модель. С o.think (имена с «размышлением») поле не шлём: как решит модель
const OR_STEPS = [{ effort: 'none' }, { effort: 'low' }, null];
const OR_STEP = new Map();
async function post(o, body) {
    if (o.think || body.reasoning || !isOpenRouter(o.base)) return postOnce(o, body);
    const mode = `${o.base}|${body.model}`;
    for (;;) {
        const step = OR_STEP.get(mode) || 0;
        const r = await postOnce(o, OR_STEPS[step] ? { ...body, reasoning: OR_STEPS[step] } : body);
        // Только отказ от самого поля: отказ от response_format разбирают вызывающие (NO_JSON_MODE)
        if (r.ok || !OR_STEPS[step] || (r.status !== 400 && r.status !== 422) || !/reasoning|effort|thinking/i.test(r.detail) || /response_format/i.test(r.detail)) return r;
        OR_STEP.set(mode, step + 1);
    }
}

// Один запрос к службе. → { ok, content, usage } или { ok: false, status, detail } (4xx — решает вызывающий). 429 и 5xx — повторы
// с паузами, таймаут и сеть — один повтор (NET_RETRIES), кончились — ошибка (failureOf в translate.js читает её как busy,
// timeout, network). Ключ не принят, денег на счёте нет — ошибка сразу: дальше все запросы такие же
async function postOnce(o, body) {
    const host = new URL(o.base).host;
    const headers = { 'Content-Type': 'application/json', ...(o.key ? { Authorization: `Bearer ${o.key}` } : {}) };
    for (let attempt = 0; ; attempt++) {
        let res;
        let text;
        try {
            res = await o.fetch(`${o.base}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(o.timeout) });
            text = await res.text();
        } catch (e) {
            if (!(o.think && e?.name === 'TimeoutError') && attempt < Math.min(NET_RETRIES, o.backoff.length)) { await sleep(o.backoff[attempt]); continue; }
            throw e;
        }
        if (res.status === 429 || res.status >= 500) {
            if (attempt < o.backoff.length) {
                const after = Number(res.headers.get('retry-after'));
                await sleep(Number.isFinite(after) && after >= 0 && res.headers.has('retry-after') ? after * 1000 : o.backoff[attempt]);
                continue;
            }
            throw Object.assign(new Error(`${host} ответил ${res.status}: служба занята`), { status: res.status });
        }
        if (res.status === 401 || res.status === 403) throw Object.assign(new Error(`${host} не принял ключ (ответ ${res.status})`), { status: res.status });
        if (res.status === 402) throw Object.assign(new Error(`${host}: на счёте нет денег (ответ 402)`), { status: 402, quota: true });
        let j = null;
        try { j = JSON.parse(text); } catch { /* не JSON — как пустой ответ */ }
        // Текст отказа службы уходит в ошибку и в окно игры: служба может повторить в нём ключ («Incorrect API key: sk-…») — без него
        const detail = String(j?.error?.message || text || '');
        if (!res.ok) return { ok: false, status: res.status, detail: (o.key ? detail.split(o.key).join('…') : detail).slice(0, 200) };
        const choice = j?.choices?.[0];
        return { ok: true, content: choice?.message?.content ?? '', finish: choice?.finish_reason, usage: j?.usage };
    }
}

// Пачка → { answers: Map(номер → ответ) } или { whole: почему } — ответа на пачку нет (не JSON, 400 у службы)
async function ask(batch, o, st) {
    const body = {
        model: o.model, stream: false, temperature: o.temperature, ...(o.maxTokens ? { max_tokens: o.maxTokens } : {}),
        ...(o.thinking ? { thinking: o.thinking } : {}),
        messages: [{ role: 'system', content: systemPrompt(o.to, o.style) }, { role: 'user', content: userMessage(batch, o) }],
    };
    const mode = `${o.base}|${o.model}`;
    for (;;) {
        const json = !NO_JSON_MODE.has(mode);
        st.requests++;
        const r = await post(o, json ? { ...body, response_format: { type: 'json_object' } } : body);
        if (!r.ok && json && (r.status === 400 || r.status === 422) && /response_format|json/i.test(r.detail)) { NO_JSON_MODE.add(mode); continue; }
        if (r.ok) {
            const u = r.usage || {};
            st.usage.prompt += u.prompt_tokens || 0;
            st.usage.completion += u.completion_tokens || 0;
            st.usage.cached += u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0;
            const answers = answersOf(r.content);
            if (answers.size) { st.good++; return { answers }; }
        }
        st.bad++;
        if (!st.good && st.bad >= BREAKER) {
            const host = new URL(o.base).host;
            throw Object.assign(new Error(`${host}: ни одного перевода за ${st.bad} запросов (${r.ok ? 'ответ не JSON' : `ответ ${r.status}${r.detail ? `: ${r.detail}` : ''}`})`), { status: r.ok ? undefined : r.status });
        }
        return { whole: r.ok ? (REFUSAL.some((re) => re.test(r.content)) ? 'refused' : 'json') : `http ${r.status}` };
    }
}

// До width задач сразу; первая ошибка — новых не берём, ждём начатые и бросаем её
async function pool(jobs, fn, width) {
    let next = 0;
    let error = null;
    const worker = async () => {
        while (!error && next < jobs.length) {
            const job = jobs[next++];
            try { await fn(job); } catch (e) { error ||= e; }
        }
    };
    await Promise.all(Array.from({ length: Math.min(width, jobs.length) }, worker));
    if (error) throw error;
}

// Куски по порядку → пачки. group (карта, событие) — сменилась, а пачка уже наполовину полна — новая: сцена целиком
function batchesOf(list, { pieces: max, chars }) {
    const out = [];
    let cur = [];
    let size = 0;
    for (const p of list) {
        const n = wordsOf(p.text).length;
        const turn = p.group !== undefined && cur.length >= max / 2 && p.group !== cur[cur.length - 1].group;
        if (cur.length && (cur.length >= max || size + n > chars || turn)) { out.push(cur); cur = []; size = 0; }
        cur.push(p);
        size += n;
    }
    if (cur.length) out.push(cur);
    return out;
}

// items — куски planRequests ({ src, text, codes, pairs, nt, … }) или просто { id, text }; у каждого id (иначе src, иначе номер),
// hint (или hints[id]) и group. opts: from, to, base, model, key, names (имена игры), style (keep | drop — обращения), fetch;
// thinking (DeepSeek: false — без «размышления»); для тестов и особых служб — timeout, backoff, batch { pieces, chars },
// parallel, temperature, maxTokens.
// → { out: Map(id → перевод с метками), failed: [{ id, why }], usage: { prompt, completion, cached }, ms, requests }.
// Ошибка (ключ, деньги, служба занята или молчит после повторов) — с e.partial: что успело перевестись
async function translateLLM(items, opts = {}) {
    const started = Date.now();
    const to = opts.to || 'en';
    if (!LANG_NAME[to] || to === 'ja' || to === 'zh') throw new Error(`Нейросеть: язык перевода ${to} не поддержан`);
    const base = String(opts.base || DEEPSEEK.base).replace(/\/+$/, '');
    const deepseek = /(^|\.)deepseek\.com$/i.test(new URL(base).hostname);
    const o = {
        from: opts.from || 'ja', to, base, model: opts.model || DEEPSEEK.model, key: opts.key || '',
        names: namesOf(opts.names), style: opts.style || defaultHonorifics(to),
        fetch: opts.fetch || ((...a) => globalThis.fetch(...a)), timeout: opts.timeout || (opts.thinking === true ? THINK_MS : REQUEST_MS), backoff: opts.backoff || BACKOFF_MS,
        batch: { ...BATCH, ...(opts.batch || {}) }, parallel: opts.parallel || PARALLEL,
        // DeepSeek: 1.0 — их значение по умолчанию; остальным — пониже, метки целее
        temperature: opts.temperature ?? (deepseek ? 1.0 : 0.3), maxTokens: opts.maxTokens ?? (deepseek ? 8192 : 0),
        // «Размышление» модели перед ответом: DeepSeek думает, если не сказать иначе, и это 88 % цены перевода. false — без него,
        // true — с ним, не задано — как решит служба. Поле thinking — из документации DeepSeek: у других служб оно зовётся
        // иначе или его нет, им не шлём
        thinking: deepseek && typeof opts.thinking === 'boolean' ? { type: opts.thinking ? 'enabled' : 'disabled' } : null,
        think: opts.thinking === true,
    };
    const hintOf = (id) => (opts.hints instanceof Map ? opts.hints.get(id) : opts.hints?.[id]);
    const usage = { prompt: 0, completion: 0, cached: 0 };
    const st = { usage, requests: 0, good: 0, bad: 0 };
    const out = new Map();
    const failed = [];
    const again = [];
    const pieces = [];
    (items || []).forEach((it, k) => {
        const id = it.id ?? it.src ?? k;
        const p = { ...it, id, text: String(it.text ?? ''), hint: it.hint ?? hintOf(id) };
        // Одни метки, ни буквы — переводить нечего
        if (!/[\p{L}\p{N}]/u.test(wordsOf(p.text))) out.set(id, p.text);
        else pieces.push(p);
    });
    // Пачка без ответа — пополам, до одного куска; негодный ответ на кусок из пачки — ещё раз одним, в конце
    const run = async (batch) => {
        const r = await ask(batch, o, st);
        if (r.whole) {
            if (batch.length === 1) { failed.push({ id: batch[0].id, why: r.whole }); return; }
            const mid = Math.ceil(batch.length / 2);
            await run(batch.slice(0, mid));
            await run(batch.slice(mid));
            return;
        }
        batch.forEach((p, k) => {
            const v = verdict(p, r.answers.get(String(k + 1)), o);
            if (v.text !== undefined) out.set(p.id, v.text);
            else if (batch.length > 1) again.push(p);
            else failed.push({ id: p.id, why: v.why });
        });
    };
    const result = () => ({ out, failed, usage, ms: Date.now() - started, requests: st.requests });
    try {
        await pool(batchesOf(pieces, o.batch), run, o.parallel);
        await pool(again.map((p) => [p]), run, o.parallel);
    } catch (e) {
        e.partial = result();
        throw e;
    }
    return result();
}

// ---- Короткие формы названий -------------------------------------------------------------------------------------
// Перевод названия в меню бывает вдвое и вчетверо шире места (utils/shortforms.js) — тогда игра рисует короткую форму (rpg-fixes).
// Просим её у той же модели: одна дешёвая пачка без «размышления» на SHORT_BATCH названий, без имён игры и подсказок — название
// понятно и само. Подсказка — одна на язык (кеш DeepSeek). Ответ здесь не проверяем: его проверит translate.js (shortOk)
const SHORT_BATCH = 80;
// Примеры на язык (живая проверка 11.11 без них: «Мист.инстр», «Вспом.предм» — сокращение вместо слова короче; имя с пояснением в
// скобках оставалось целиком). Синонимы из примеров («Реликвии», «Скована») модель брала и сама, и выходило «Метан.» из «Метательные
// навыки», «Демон» из «Повелитель демонов» — смысл другой. Теперь ответ берём, только если слова — начала слов названия, по порядку и
// с первым словом (utils/shortforms.js, shortWhy): примеры — только такие, обрубок с точкой, первое слово одно, пояснение обрублено
// Повторный запрос WILLOW GLEN 12.11 дал «Пре», «Спрос о», «(Нет пред. для» — обрубок без точки, предлог в конце, скобка без пары: о них
// тоже сказано (такой ответ shortWhy отсеет, а повтор стоит денег)
const SHORT_SAMPLE = {
    en: [['Mysterious artifacts', 'Myst. artifacts'], ['Lord of darkness', 'Lord'], ['Rina (unable to move)', 'Rina (unable)'], ['Small restoration potion', 'Small potion']],
    ru: [['Таинственные артефакты', 'Таинств. артефакты'], ['Повелитель тьмы', 'Повелитель'], ['Рина (не может двигаться)', 'Рина (не двиг.)'], ['Малое зелье восстановления', 'Мал. зелье']],
    de: [['Geheimnisvolle Artefakte', 'Geheimn. Artefakte'], ['Herrscher der Finsternis', 'Herrscher'], ['Rina (kann sich nicht bewegen)', 'Rina (nicht bew.)'], ['Kleiner Wiederherstellungstrank', 'Kleiner Wiederh.']],
};
function shortPrompt(to) {
    const lang = LANG_NAME[to];
    const sample = SHORT_SAMPLE[to] || SHORT_SAMPLE.en;
    const input = JSON.stringify({ labels: Object.fromEntries(sample.map(([text, short], k) => [k + 1, { text, max: [...short].length }])) });
    const output = JSON.stringify(Object.fromEntries(sample.map(([, short], k) => [k + 1, short])));
    return [
        `You shorten labels in the menus of an RPG Maker game translated into ${lang}: names of items, skills, classes, states, enemies, places, item categories, menu commands and character titles. The translation is too wide for the place the game draws it in, so the player sees the short label instead.`,
        'Input: a JSON object {"labels": {"id": {"text": label, "max": N}}}.',
        `Output: only a JSON object {"id": "short label"} with every id. Example: ${input} → ${output}`,
        'Rules:',
        '- At most max characters, spaces included. Always return a label shorter than the text.',
        '- Cut words with a period, keep the first word, never replace words. Every word of the short label is the start of a word of the text (at least 3 letters and a period, or 4 letters), in the same order; words after the first may be dropped (examples 1, 2 and 4). Never end on a preposition or conjunction; close every bracket you keep.',
        '- No synonyms, other word forms or new words: a label with another word means another thing. For a name with a note in brackets, keep the name and cut the note (example 3).',
        '- Personal names stay as written. Keep numbers, +, %, ♥ and ♪.',
        `- ${lang} only. No quotes, ellipsis, notes or explanations.`,
    ].join('\n');
}

// items — [{ id, text, max }]. opts — как у translateLLM: to, base, model, key, fetch, timeout, backoff, temperature. → { out: Map(id →
// ответ модели), usage, requests }. Пачка без ответа (не JSON, 4xx) — её названия без короткой формы. Ошибка (ключ, деньги, служба
// молчит после повторов) — с e.partial: что успело и сколько токенов оплачено
async function shortenLLM(items, opts = {}) {
    const to = opts.to || 'en';
    if (!LANG_NAME[to] || to === 'ja' || to === 'zh') throw new Error(`Нейросеть: язык перевода ${to} не поддержан`);
    const base = String(opts.base || DEEPSEEK.base).replace(/\/+$/, '');
    const deepseek = isDeepSeek(base);
    const o = {
        base, model: opts.model || DEEPSEEK.model, key: opts.key || '', fetch: opts.fetch || ((...a) => globalThis.fetch(...a)),
        timeout: opts.timeout || REQUEST_MS, backoff: opts.backoff || BACKOFF_MS, think: false,
    };
    const usage = { prompt: 0, completion: 0, cached: 0 };
    const out = new Map();
    let requests = 0;
    const mode = `${base}|${o.model}`;
    try {
        for (let at = 0; at < items.length; at += SHORT_BATCH) {
            const batch = items.slice(at, at + SHORT_BATCH);
            const labels = Object.fromEntries(batch.map((p, k) => [k + 1, { text: String(p.text), max: p.max }]));
            const body = {
                model: o.model, stream: false, temperature: opts.temperature ?? (deepseek ? 1.0 : 0.3), ...(deepseek ? { max_tokens: 8192, thinking: { type: 'disabled' } } : {}),
                messages: [{ role: 'system', content: shortPrompt(to) }, { role: 'user', content: JSON.stringify({ language: LANG_NAME[to], labels }) }],
            };
            let r;
            for (;;) {
                const json = !NO_JSON_MODE.has(mode);
                requests++;
                r = await post(o, json ? { ...body, response_format: { type: 'json_object' } } : body);
                if (!r.ok && json && (r.status === 400 || r.status === 422) && /response_format|json/i.test(r.detail)) { NO_JSON_MODE.add(mode); continue; }
                break;
            }
            if (!r.ok) continue;
            const u = r.usage || {};
            usage.prompt += u.prompt_tokens || 0;
            usage.completion += u.completion_tokens || 0;
            usage.cached += u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0;
            const answers = answersOf(r.content);
            batch.forEach((p, k) => { const v = answers.get(String(k + 1)); if (typeof v === 'string') out.set(p.id, v); });
        }
    } catch (e) {
        e.partial = { out, usage, requests };
        throw e;
    }
    return { out, usage, requests };
}

// ---- Короткий ответ JSON ------------------------------------------------------------------------------------------
// Один запрос — один ответ объектом: пересказ «Ранее в игре» (services/recap.js), названия сцен (sceneTitles.js), «О чём игра»
// (gameAbout.js). Без «размышления» (DeepSeek): ответ в несколько строк, а «размышление» — львиная доля цены. Подсказка system —
// одна на язык и задачу: у DeepSeek одинаковое начало запроса берётся из кеша. c — llmConfig; opts — fetch, timeout, backoff (тесты).
// → { json: объект или null (ответ не JSON), usage, cost }. Ошибка службы (ключ, деньги, занята после повторов, 4xx) — со status,
// usage и cost: запрос мог быть оплачен
async function askJSON({ system, user, maxTokens = 700, temperature } = {}, c, opts = {}) {
    if (!c) throw Object.assign(new Error('Нейросеть не настроена'), { status: 400 });
    const base = String(c.base || DEEPSEEK.base).replace(/\/+$/, '');
    const deepseek = isDeepSeek(base);
    const o = {
        base, key: c.key || '', fetch: opts.fetch || ((...a) => globalThis.fetch(...a)), timeout: opts.timeout || REQUEST_MS,
        backoff: opts.backoff || BACKOFF_MS, think: false,
    };
    // Потолок ответа — всем службам: он намного ниже их собственного (8–16 тыс.), а ответ, что пошёл по кругу, не съест счёт
    const body = {
        model: c.model || DEEPSEEK.model, stream: false, temperature: temperature ?? (deepseek ? 1.0 : 0.3), max_tokens: maxTokens,
        ...(deepseek ? { thinking: { type: 'disabled' } } : {}),
        messages: [{ role: 'system', content: String(system || '') }, { role: 'user', content: typeof user === 'string' ? user : JSON.stringify(user) }],
    };
    const mode = `${base}|${body.model}`;
    const at = Date.now();
    const usage = { prompt: 0, completion: 0, cached: 0 };
    // Цена от самой службы (OpenRouter пишет её в usage.cost, в долларах): своей таблицы цен хватает только на DeepSeek, а без
    // цены расход людей писался бы как 0 и дневной потолок (services/ask.js) не наполнялся
    // Своя модель (isLocal) цену не называет, и называть нечего: 0. Иначе каждый вопрос человека писался бы в счёт дня худшим
    // случаем (ask.js, billed), и потолок дня съедали бы вопросы, за которые никто не платил
    let said = isLocal(base) ? 0 : null;
    const add = (u = {}) => {
        usage.prompt += u.prompt_tokens || 0;
        usage.completion += u.completion_tokens || 0;
        usage.cached += u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0;
        if (Number.isFinite(u.cost) && u.cost >= 0) said = (said || 0) + u.cost;
    };
    // null — службу спросили, а цены не знаем: ни в таблице, ни от неё самой. Запрос не дошёл (catch ниже) — 0, как у DeepSeek
    const costNow = () => costOf(usage, c, at) ?? said;
    let r;
    try {
        for (;;) {
            const json = !NO_JSON_MODE.has(mode);
            r = await post(o, json ? { ...body, response_format: { type: 'json_object' } } : body);
            if (!r.ok && json && (r.status === 400 || r.status === 422) && /response_format|json/i.test(r.detail)) { NO_JSON_MODE.add(mode); continue; }
            break;
        }
    } catch (e) {
        throw Object.assign(e, { usage, cost: costNow() ?? 0 });
    }
    if (!r.ok) throw Object.assign(new Error(`${new URL(base).host} ответил ${r.status}${r.detail ? `: ${r.detail}` : ''}`), { status: r.status, usage, cost: 0 });
    add(r.usage);
    const s = String(r.content || '').replace(/^\s*<think>[\s\S]*?<\/think>/i, '').replace(/```(?:json)?/gi, '').trim();
    let json = null;
    try { json = JSON.parse(s); } catch { json = firstObject(s) ?? null; }
    if (!json || typeof json !== 'object' || Array.isArray(json)) json = null;
    return { json, usage, cost: costNow() };
}

// Цена задач askJSON заранее: на запрос — prompt токенов, из них cached из кеша, completion ответа. → { usd: [вне пика, в пик]
// или null (цены службы не знаем), sec } — как estimateOf; два запроса сразу
function estimateAsk({ requests = 0, prompt = 0, cached = 0, completion = 0, sec = 2 } = {}, c = null) {
    const p = c && isDeepSeek(c.base) ? PRICES[c.model] : null;
    const one = (k) => (cached * p.hit + Math.max(0, prompt - cached) * p.miss + completion * p.out) * k * requests / 1e6;
    return { usd: p ? [one(0.5), one(1)] : null, sec: Math.round((requests * sec) / PARALLEL) };
}

module.exports = { llmConfig, check, translateLLM, shortenLLM, shortPrompt, systemPrompt, answersOf, verdict, askJSON, estimateAsk, DEEPSEEK, BATCH, WORDS, SHORT_BATCH, PRICES, PRICES_READ, LANG_NAME, REFUSAL, priceOf, peakAt, costOf, estimateOf, balanceOf, titleOf, isDeepSeek, isLocal };
