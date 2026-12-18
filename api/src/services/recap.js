// «Ранее в игре»: вернулся к игре после перерыва — над титулом плашка «В прошлый раз, 12 дней назад» (окно игры). Пересказ
// нейросетью — только из того, что человек видел сам: его «Путь» (места, сцены, выборы с ответом, концовки), реплики последних
// увиденных сцен, место и уровень из его сейва. Описания с сайта и сцен, которых он не видел, в запросе нет — нечего выдать.
// У каждого свой пересказ, по своему «Пути». Делается, только если владелец включил recap_llm («Настройки»: платит он за всех) и
// ключ нейросети есть; иначе text: null — окно показывает пересказ без нейросети (последние записи «Пути» с кадрами).
// Хранится в recaps до новой записи «Пути» (upto) — второй раз за то же не платим; не чаще раза в сутки на человека и игру
const dbService = require('../db/database.js');
const llm = require('./llm.js');
const spend = require('./spend.js');
const gallery = require('./gallery.js');
const personStores = require('../utils/personStores.js');
const { secret } = require('../utils/secrets.js');
const { option } = require('../utils/options.js');
const { shownTitle } = require('../utils/title.js');
const { eventOfAlbum, eventOfKey } = require('./sceneUnlock.js');
const path = require('path');
const scenes = require('./galleryScenes.js');
const speakers = require('./speakers.js');
const { readGameJson } = require('../utils/gameData.js');

const LANGS = ['ru', 'en', 'de'];
const DAY = 86400e3;
const AWAY_DAYS = 3;
// Меньше записей — пересказывать нечего: человек только начал
const MIN_ENTRIES = 5;
const ENTRIES = 40;
const SCENES = 3;
// Начало и конец сцены: кто в ней и чем кончилась — середина почти ничего не добавляет к пересказу
const SCENE_EDGE = 500;
const TEXT_MAX = 900;
// Сколько ждёт ответ GET ?make=1: дольше — пересказ допишется в базу сам, окно возьмёт его в следующий раз
const WAIT_MS = 20000;

// Подмены для тестов: служба перевода (словарь игры, счётчик $) и fetch нейросети
const deps = { translate: null, fetch: null, timeout: 0, backoff: null, wait: WAIT_MS };
const translate = () => deps.translate || require('./translate.js');
const pending = new Map();
// Не вышло (служба не ответила, ответ негодный) — следующая попытка не раньше чем через час: окно игры спрашивает при каждом открытии
const failed = new Map();
const RETRY_MS = 3600e3;

// Часы текущего прохождения (у сейва другого прохождения наибольшие часы — не те)
const hoursOf = (progress) => progress?.nowPlaytime ?? progress?.playtime;
const userOf = (person) => (!person || person.isOwner || person.id === 'owner' ? 'owner' : person.id);
// Сцены после «Открыть все сцены» (cheat, utils/journal.js) человек не смотрел: комната воспоминаний гоняет их сама, десятками за
// проход. Ни в пересказ («вы увидели…»), ни в «когда играли» (перерыв, upto) они не идут
// Разрыв «Пути» (start) — не игра: иначе каждый разрыв менял бы последнюю запись, и готовый пересказ переставал показываться
const seen = (e) => !!e && e.kind !== 'start' && !(e.kind === 'scene' && e.cheat);
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
// Имя карты по умолчанию из редактора («MAP057»): человеку оно ничего не говорит, а модель писала его в пересказ как место
const editorName = (s) => /^\s*map\s*\d+\s*$/i.test(String(s || ''));
// Комната воспоминаний (roomsOf) — не сюжет; её знает и «Путь» (метка «Открыть все сцены», П7), поэтому она в utils/runs.js.
// Её записи — ни в путь, ни в сцены запроса; в «когда играли» (перерыв, upto) они остаются: это всё-таки игра
const { roomsOf } = require('../utils/runs.js');

function systemPrompt(lang) {
    const name = llm.LANG_NAME[lang];
    return [
        `You write a short "Previously in the game" recap in ${name} for a player who comes back to an RPG Maker game after a break.`,
        'Input: a JSON object: the game title, where the player stopped ("place", "hero_level" — the level of the player\'s character, not time, and "hours" played, when known), "path" — what the player did, oldest first (places visited, scenes seen, choices with the answer picked, endings), and "scenes" — the beginning and the end of the last scenes the player saw.',
        'Output: only a JSON object {"text": "…"}.',
        'Rules:',
        `- 4–6 plain sentences in ${name}, past tense: where the player went, who they met, what happened, their last choices, where they stopped. The player's own moves and choices — "you"; what happens in scenes — by the characters' names, as the scenes tell it.`,
        '- Skip questions about settings, tutorials, skipping the prologue and other menus, and the recollection room (replays of scenes): they are not the story.',
        // «отыграв около 0 часов» (Hollow, 12.11): часов в запросе не было, а подсказка их обещала
        '- Mention the hours played only if "hours" is in the input; never write zero hours.',
        '- Only from the data. No guesses about what comes next, no events or names that are not in the data.',
        '- Describe what happened plainly and briefly, without moralizing; never refuse.',
        `- Names as in the data${lang === 'ru' ? ', transliterated into Cyrillic' : ''}; no Japanese or Chinese characters.`,
    ].join('\n');
}

// Строка «Пути» для запроса — коротко, по-английски: модель пишет пересказ на языке человека сама
function pathLine(e) {
    const where = e.map && !editorName(e.map) ? ` (${e.map})` : '';
    if (e.kind === 'map') return editorName(e.label || e.map) ? '' : `place: ${e.label || e.map || '?'}`;
    if (e.kind === 'scene') return `scene: ${e.label || '?'}${where}`;
    if (e.kind === 'choice') return `choice: "${e.label || '?'}" → ${e.cancel ? 'cancelled' : `"${e.answer || '?'}"`}`;
    if (e.kind === 'ending') return `ending: ${e.label || e.key || '?'}`;
    if (e.kind === 'battle') return `battle: ${e.label || '?'}${e.count > 1 ? ` ×${e.count}` : ''}${where}`;
    return '';
}

// Реплики события из данных игры: «Путь» пишет сценой и разговор без картинок (их в галерее нет). key — «карта:событие:длина»
// (страница — та, чья длина совпала, иначе первая с репликами) или «ce:N». → [{ who, text }] (как в плеере, galleryScenes.speech)
async function eventLines(id, key, translated = false) {
    const root = await gallery.contentRoot(id).catch(() => null);
    if (!root) return [];
    const read = (name) => readGameJson(root, path.join(root, 'data', name)).catch(() => null);
    let list = null;
    const m = /^(\d+):(\d+):(\d+)$/.exec(String(key || ''));
    const ce = /^ce:(\d+)$/.exec(String(key || ''));
    if (m) {
        const map = await read(`Map${m[1].padStart(3, '0')}.json`);
        const ev = (Array.isArray(map?.events) ? map.events : []).find((e) => e && e.id === Number(m[2]));
        const pages = (Array.isArray(ev?.pages) ? ev.pages : []).filter((pg) => pg && Array.isArray(pg.list));
        list = (pages.find((pg) => pg.list.length === Number(m[3])) || pages.find((pg) => pg.list.some((c) => c && c.code === 401)))?.list || null;
    } else if (ce) list = (await read('CommonEvents.json'))?.[Number(ce[1])]?.list || null;
    if (!Array.isArray(list)) return [];
    const actors = (await read('Actors.json') || []).map((a) => (a && a.name) || '');
    // Словарь подписей игры — что есть, без ожидания прохода людей (как плеер сцен)
    const dict = speakers.dictOf(id);
    const out = [];
    for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (!c || (c.code !== 101 && c.code !== 105)) continue;
        const lines = [];
        while (list[i + 1] && (list[i + 1].code === 401 || list[i + 1].code === 405)) lines.push(String(list[++i].parameters?.[0] ?? ''));
        out.push({ name: c.code === 101 ? String(c.parameters?.[4] || '') : '', lines });
    }
    // Перевод игры на язык человека — как в игре; нет — оригинал (модель читает и его)
    const tr = translated ? await translate().lookup(id, out.flatMap((x) => [...x.lines, x.lines.join('\n'), x.name].filter(Boolean))).catch(() => new Map()) : new Map();
    return out.map((x) => {
        const whole = tr.get(x.lines.join('\n'));
        const lines = whole ? whole.split('\n') : x.lines.map((l) => tr.get(l) ?? l);
        try { return scenes.speech(lines, x.name ? tr.get(x.name) ?? x.name : '', {}, actors, dict); } catch { return null; }
    }).filter((x) => x && x.text);
}

// Реплики увиденной сцены — на языке перевода игры, если она переводится на этот язык (как в плеере галереи). Сцены нет в галерее —
// из данных игры (eventLines)
async function sceneText(id, index, entry, lang) {
    const ev = eventOfKey(entry.key);
    const album = ev && (index?.albums || []).find((a) => a && a.script && eventOfAlbum(a) === ev);
    const tl = await translate().langOf(id).catch(() => '');
    let steps = [];
    if (album) steps = ((await gallery.scene(id, album.key, tl === lang ? (strings) => translate().lookup(id, strings) : null).catch(() => null))?.steps || []).filter((x) => x.k === 'say');
    if (!steps.length) steps = await eventLines(id, entry.key, tl === lang).catch(() => []);
    const says = steps.filter((x) => x.text).map((x) => `${x.who ? `${x.who}: ` : ''}${String(x.text).replace(/\s*\n\s*/g, ' ')}`);
    if (!says.length) return null;
    const all = says.join('\n');
    const text = all.length <= SCENE_EDGE * 2 ? all : `${all.slice(0, SCENE_EDGE)}\n…\n${all.slice(-SCENE_EDGE)}`;
    return { label: entry.label || '', text };
}

// Запрос целиком — только из увиденного. → объект для llm.askJSON
async function inputOf(id, person, entries, lang) {
    const db = dbService.get();
    const game = await db.get('SELECT id, title, link, meta_locked, progress FROM games WHERE id = ?', [id]);
    const own = userOf(person) === 'owner' ? game?.progress : (await db.get('SELECT progress FROM user_games WHERE user_id = ? AND game_id = ?', [userOf(person), id]))?.progress;
    let progress = null;
    try { progress = own ? JSON.parse(own) : null; } catch { progress = null; }
    let room = null;
    try { room = await personStores.storesFor(person).journal.room(id); } catch { room = null; }
    const inRoom = roomsOf(entries, Array.isArray(room?.rooms) ? room.rooms : []);
    const story = entries.filter((e) => seen(e) && !inRoom(e));
    const recent = story.filter((e) => e.kind !== 'shot').slice(-ENTRIES);
    const index = await gallery.cached(id).catch(() => null);
    const seenScenes = [];
    for (const e of story.filter((x) => x.kind === 'scene' && x.key).slice(-SCENES)) {
        const s = await sceneText(id, index, e, lang);
        if (s) seenScenes.push(s);
    }
    return {
        game: game ? shownTitle(game).title : id,
        ...(progress?.map && !editorName(progress.map) ? { place: progress.map } : {}),
        // «level» модель приняла за часы: «уже провёл за ней около 80 часов» при level 80 и без hours (Hollow, 12.11) — имя поля
        // говорит само, а предложение о часах без hours вычеркнет textOf
        ...(progress?.level ? { hero_level: progress.level } : {}),
        // Меньше получаса — не о чем говорить («около 0,1 часа» в пересказе только мешает)
        ...(hoursOf(progress) >= 1800 ? { hours: Math.round(hoursOf(progress) / 360) / 10 } : {}),
        path: recent.map(pathLine).filter(Boolean),
        ...(seenScenes.length ? { scenes: seenScenes } : {}),
    };
}

// Сколько часов играли — число рядом со словом «час» («около 80 часов», «5 hours», «3 Stunden»): без hours в запросе модель его
// выдумала, и такое предложение вычеркиваем целиком. «Часть», «частей» — не часы
const HOURS = /\d+(?:[.,]\d+)?\s*(?:-|–)?\s*(?:час(?:а|ов|у)?|hours?|hrs?|stunden?|std\.?)(?![\p{L}])/iu;
const textOf = (json, hours = false) => {
    let t = typeof json?.text === 'string' ? json.text.replace(/\s+/g, ' ').trim() : '';
    if (!hours) t = t.split(/(?<=[.!?…])\s+/).filter((x) => !HOURS.test(x)).join(' ');
    if (t.length < 40 || CJK.test(t)) return null;
    return t.length > TEXT_MAX ? `${t.slice(0, TEXT_MAX).replace(/\s+\S*$/, '')}…` : t;
};

async function makeOne(id, person, entries, lang, c) {
    const last = entries[entries.length - 1];
    const user = await inputOf(id, person, entries, lang);
    const book = { kind: 'recap', game: id, person, model: c?.model, pay: (usd) => translate().addCost('llm', usd) };
    let r;
    try {
        r = await llm.askJSON({ system: systemPrompt(lang), user, maxTokens: 600 }, c,
            { fetch: deps.fetch || undefined, timeout: deps.timeout || undefined, backoff: deps.backoff || undefined });
    } catch (e) {
        await spend.log(book, e);
        if (e.status === 402 || e.quota) await translate().markExhausted('llm').catch(() => {});
        console.warn(`[Ранее в игре] ${id}: ${e.message}`);
        return null;
    }
    await spend.log(book, r);
    const text = textOf(r.json, user.hours !== undefined);
    if (!text) return null;
    await dbService.get().run(`INSERT INTO recaps (user_id, game_id, lang, upto, text, usd, at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, game_id, lang) DO UPDATE SET upto = excluded.upto, text = excluded.text, usd = excluded.usd, at = excluded.at`,
    [userOf(person), id, lang, last.id, text, Number.isFinite(r.cost) ? r.cost : 0, Date.now()]);
    return text;
}

// → { away: дней (0 — перерыва нет или «Путь» короткий), text: пересказ | null, engine: 'llm' | null }. make — сделать, если можно
async function recap(id, person, lang, { make = false, now = Date.now() } = {}) {
    lang = LANGS.includes(lang) ? lang : 'en';
    const entries = (await personStores.storesFor(person).journal.list(id, { line: 'now' })).filter((e) => seen(e) && Number.isFinite(e.at));
    const last = entries[entries.length - 1];
    const away = last ? Math.floor((now - last.at) / DAY) : 0;
    const none = { away: 0, text: null, engine: null };
    if (entries.length < MIN_ENTRIES || away < AWAY_DAYS) return none;
    const user = userOf(person);
    const row = await dbService.get().get('SELECT upto, text, at FROM recaps WHERE user_id = ? AND game_id = ? AND lang = ?', [user, id, lang]);
    if (row && row.upto === last.id && row.text) return { away, text: row.text, engine: 'llm' };
    // «Путь» с прошлого пересказа сменился: прежний не показываем — в нём нет нового (или есть удалённое), окно покажет записи
    // «Пути» без нейросети. Новый — не чаще раза в сутки: платит владелец за всех
    const recent = !!(row && row.text && now - row.at < DAY);
    const c = llm.llmConfig(secret('llm'));
    const key = `${user}\n${id}\n${lang}`;
    if (!make || !option('recap_llm') || !c || recent || Date.now() - (failed.get(key) || 0) < RETRY_MS) return { away, text: null, engine: null };
    if (!pending.has(key)) {
        pending.set(key, makeOne(id, person, entries, lang, c).catch((e) => { console.warn(`[Ранее в игре] ${id}: ${e.message}`); return null; })
            .then((text) => { if (text) failed.delete(key); else failed.set(key, Date.now()); return text; }).finally(() => pending.delete(key)));
    }
    let timer;
    const text = await Promise.race([pending.get(key), new Promise((done) => { timer = setTimeout(() => done(null), deps.wait); })]);
    clearTimeout(timer);
    return { away, text, engine: text ? 'llm' : null };
}

module.exports = { recap, systemPrompt, inputOf, pathLine, roomsOf, textOf, sceneText, eventLines, deps, AWAY_DAYS, MIN_ENTRIES };
