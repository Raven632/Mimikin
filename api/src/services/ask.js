// «Спросить игру»: человек пишет вопрос («где ключ от подвала?», «куда дальше?») — короткий ответ только по кускам самой игры, с
// источником (место, событие, сцена) и, где можно, «Открыть сцену». Ход: (1) слова поиска — из вопроса, слов игры (terms) и имён
// людей; игра на другом языке — нейросеть переписывает вопрос словами игры (≈ 0,01 ¢);
// (2) поиск по тексту игры (askIndex.js) и репликам сцен (sceneLines.gameLines); (3) без «Можно спойлеры» — только то, что человек
// видел сам (его «Путь» и новый сейв, считает сервер, а не окно); (4) ответ нейросетью только по этим кускам, со
// ссылками на них. Ссылок нет — «в том, что вы видели, этого нет» и сколько есть дальше по игре.
// Платит владелец: сам он спрашивает без потолка (видит цену), люди — только если он разрешил (ask_people), и все вместе не больше
// ask_daily_cents центов в сутки (UTC), каждый — не больше PER_PERSON вопросов. Тот же вопрос при том же увиденном за сутки — из
// ask_log даром. Текст вопроса не храним — только отпечаток. Ключа нет или людям нельзя — «Поиск по игре»: те же куски без ответа.
// «Что делать дальше?» — тот же вопрос без слов (stuck без q): где человек сейчас (живая игра или новый сейв), кто рядом, отряд,
// последние реплики, куда отсюда, что здесь не сделано, где ждёт невиденное (sceneUnlock) — и 1–3 предложения о
// следующем шаге. Без спойлеров невиденное — только направлением: ни названия, ни того, что там будет
const crypto = require('crypto');
const fsp = require('fs').promises;
const path = require('path');
const dbService = require('../db/database.js');
const llm = require('./llm.js');
const ledger = require('./spend.js');
const gallery = require('./gallery.js');
const askIndex = require('./askIndex.js');
const sceneLines = require('./sceneLines.js');
const sceneUnlock = require('./sceneUnlock.js');
const sceneTitles = require('./sceneTitles.js');
const personStores = require('../utils/personStores.js');
const { secret } = require('../utils/secrets.js');
const { option } = require('../utils/options.js');
const { shownTitle } = require('../utils/title.js');
const { keyName } = require('../utils/keyName.js');

const LANGS = ['ru', 'en', 'de'];
const Q_MAX = 300;
const DAY = 86400e3;
const PER_PERSON = 40;
const KEEP = 200;
// Куски в запросе: не больше 12 000 знаков — так вопрос стоит не дороже 1 ¢ и в часы пик (≈ 9 тыс. токенов японского текста)
const PIECES_CHARS = 12000;
const CHUNKS = 30;
const SCENES = 10;
const SCENE_GROUPS = 12;
const SEARCH_SHOWN = 5;
const PATH = 15;
const MAX_TOKENS = 400;
const NEXT_TOKENS = 250;
const ANSWER_MAX = 600;
const SNIPPET = 260;
const PEOPLE_MS = 8000;
// Имена говорящих в «Куда идти ›» и «Что делать дальше?» — только ссылки на людей: бесплатный ответ не ждёт их дольше, чем нужно, чтобы не тормозить
const SPEAKERS_MS = 1500;
// Цена вопроса заранее: переписать вопрос ≈ 450 токенов (подсказка из кеша) и ответ ≈ 5 000 токенов кусков, ≈ 180 токенов ответа.
// «Что делать дальше?» — без переписывания, кусков меньше (NEXT_CHARS): ≈ 3 000 токенов (подсказка ≈ 550 из кеша; на деле —
// от 1 700 без спойлеров до 3 100 со спойлерами), ответ ≈ 120
const RATE = { rewrite: { prompt: 450, cached: 350, completion: 60 }, answer: { prompt: 5000, cached: 650, completion: 180 }, next: { prompt: 3000, cached: 550, completion: 120 } };
// «Что делать дальше?»: кусков — до NEXT_CHARS знаков; совпадений по именам выходов и событий — NEXT_RELATED, сцен — NEXT_SCENES;
// невиденного впереди — AHEAD (условия считаем у AHEAD_TRY ближайших); кто рядом — NEAR событий не дальше NEAR_STEPS шагов
const NEXT_CHARS = 8000;
const NEXT_RELATED = 6;
const NEXT_SCENES = 2;
const AHEAD = 3;
const AHEAD_TRY = 10;
const NEAR = 3;
// Версия «Что делать дальше?»: ответ того же сейва за сутки берётся из журнала. Подсказка и куски сменились (2 — без слов движка,
// «рядом» без невидимых событий, имена из «Кто есть кто») — прежний ответ («установите переключатель») не возвращаем
const NEXT_VERSION = 2;
const NEAR_STEPS = 6;
// Живое из игры: номеров переключателей, чисел, предметов, своих переключателей — не больше LIVE_MAX, реплик — LIVE_LINES
const LIVE_MAX = 3000;
const LIVE_LINES = 12;

const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/gu;
const CJK1 = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
const REFUSAL = /\b(?:I can(?:'|no)?t|I cannot|I'm sorry|as an AI|content policy)\b|не могу (?:помочь|ответить|выполнить)|als KI|kann ich nicht/i;
const STUCK = /застрял|не знаю,? (?:куда|что делать)|куда (?:дальше|идти|теперь)|что (?:дальше|теперь делать)|\bstuck\b|what (?:now|next)|where (?:now|next|to go)|komme nicht weiter|feststeck|wohin (?:jetzt|als nächstes)|was nun/i;
const ENDINGS = /концовк|финал|\bending|\bend\b|\bende\b|schluss|エンディング|ＥＮＤ|\bEND\b/i;
const KINDS = ['where', 'how', 'who', 'what', 'stuck'];
const asArray = (v) => (Array.isArray(v) ? v : []);
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 20);
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const cut = (s, n) => { const t = flat(s); return t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : t; };
const llmOf = () => llm.llmConfig(secret('llm'));
const isOwner = (p) => !p || p.isOwner || p.id === 'owner';
const userOf = (p) => (isOwner(p) ? 'owner' : p.id);
const dayStart = (now) => { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };

// Подмены для тестов: служба перевода (счётчик $, «денег нет», язык и строки перевода), fetch нейросети, ожидание сборки индекса
const deps = { translate: null, fetch: null, timeout: 0, backoff: null, wait: 20000, people: null };
const translate = () => deps.translate || require('./translate.js');
const llmOpts = () => ({ fetch: deps.fetch || undefined, timeout: deps.timeout || undefined, backoff: deps.backoff || undefined });

// ---- Слова вопроса ----------------------------------------------------------------------------------------------------
// Служебные слова вопроса — не слова поиска («где», «как», «the»)
const STOP = new Set(`где как кто что куда когда зачем почему откуда какой какая какое какие чем чего кого кому мне меня мой моя
    мою мое моё это этот эта эти тот та то там тут здесь есть был была было были будет можно нужно надо ли ещё еще уже или для про
    при над под без так все всё всех она они оно его её ему ней нему них вам вас вы ты тебя тебе нас мы найти взять получить
    сделать открыть пройти идти дальше теперь игра игре игры игру
    where how who what when why which whose the and for with from that this these those there here have has had does did can
    could should would will get find take open make where's what's who's is are was were you your my me mine game it its about
    wo wie wer was wann warum welche welcher welches der die das den dem des ein eine einen und oder mit von für ist sind war
    kann ich mich mein meine du dein bekomme finde finden spiel`.split(/\s+/).filter(Boolean));
// Окончания — долой: «подвала» найдёт «подвал», «keys» — «key», «Schlüssels» — «Schlüssel» (слово потом ищется приставкой)
const ENDS = {
    ru: ['ами', 'ями', 'ого', 'его', 'ому', 'ему', 'ых', 'их', 'ую', 'юю', 'ая', 'яя', 'ое', 'ее', 'ые', 'ие', 'ый', 'ий', 'ой', 'ом', 'ем', 'ам', 'ям', 'ах', 'ях', 'ов', 'ев', 'а', 'я', 'ы', 'и', 'у', 'ю', 'е', 'о'],
    en: ['ing', 'es', 'ed', 's'],
    de: ['en', 'er', 'es', 'em', 'n', 's', 'e'],
};
function stem(w, lang) {
    const low = w.toLowerCase();
    for (const e of ENDS[lang] || []) if (low.length - e.length >= 3 && low.endsWith(e)) return low.slice(0, -e.length);
    return low;
}
function contentWords(q, lang) {
    const out = [];
    for (const w of String(q || '').split(/[^\p{L}\p{N}]+/u)) {
        if (!w) continue;
        // Японский и китайский вопрос: слова — иероглифы и катакана подряд, кана между ними — частицы («地下室の鍵は» — 地下室, 鍵)
        if (CJK1.test(w)) { out.push(...(w.match(/[\p{sc=Han}々]+|[\p{sc=Katakana}ー]{2,}/gu) || [])); continue; }
        if (w.length < 3 && !/\d/.test(w)) continue;
        if (STOP.has(w.toLowerCase())) continue;
        out.push(stem(w, lang));
    }
    return [...new Set(out)].slice(0, 12);
}
// Что спрашивают — по вопросительному слову (\b в JS не знает кириллицы: границы слова — сами)
const wordRe = (list) => new RegExp(`(?:^|[^\\p{L}])(?:${list})(?:[^\\p{L}]|$)`, 'iu');
const WHERE = wordRe('где|куда|откуда|where|wo|wohin|woher');
const HOW = wordRe('как|how|wie');
const WHO = wordRe('кто|who|wer');
const kindOf = (q) => (STUCK.test(q) ? 'stuck' : WHERE.test(q) ? 'where' : HOW.test(q) ? 'how' : WHO.test(q) ? 'who' : 'what');

// Имена из вопроса — написанием игры: слова игры (terms: перевод → оригинал) на языке человека
async function namesIn(id, q, lang) {
    const f = flat(q).toLowerCase();
    if (!f) return [];
    let rows = [];
    try { rows = await dbService.get().all("SELECT src, text FROM terms WHERE lang = ? AND game IN ('', ?) AND text != ''", [lang, id]); } catch { rows = []; }
    const out = [];
    for (const r of rows) {
        const t = flat(r.text).toLowerCase();
        if (t.length >= 3 && f.includes(t.length > 5 ? t.slice(0, -1) : t)) out.push({ src: r.src, text: r.text });
        if (out.length >= 8) break;
    }
    return out;
}

// Имена в кусках «Что делать дальше?» так, как их пишет «Кто есть кто» (people.shownNames): кто рядом, отряд, кто говорил
// последним. Без этого модель переводила их сама («Рина» против «Лина» в «Кто есть кто»). → [{ name, as }], где написание другое
async function nextNames(id, lang, st, now) {
    const want = new Set([...asArray(st?.near).map((e) => e.name), ...asArray(now?.party).map((a) => a.name),
        ...asArray(now?.lines).map((l) => (/^([^:：「」]{1,24})[:：]/.exec(String(l)) || [])[1])].map(flat).filter(Boolean));
    const people = deps.people || require('./people.js');
    if (!want.size || typeof people.shownNames !== 'function') return [];
    let timer;
    const shown = await Promise.race([Promise.resolve().then(() => people.shownNames(id, lang)).catch(() => null),
        new Promise((r) => { timer = setTimeout(() => r(null), PEOPLE_MS); })]);
    clearTimeout(timer);
    if (!(shown instanceof Map)) return [];
    return [...want].map((name) => ({ name, as: shown.get(name) })).filter((x) => x.as && x.as !== x.name).slice(0, 12);
}

// ---- Что человек видел ------------------------------------------------------------------------------------------------
// По его «Пути» (сцены после «Открыть все сцены» — не в счёт) и самому новому сейву: карты, где был; найденные сцены; концовки.
// Событие на карте видно, если на карте он был и условия страницы выполнены в сейве (страница без условий — всегда); событие сцены
// галереи — только найденной сценой. Общее событие — найденная сцена, включённый переключатель автозапуска, или все, кто его зовёт,
// видны. Предмет — в сумке или его дают на увиденном месте
async function seenOf(id, person, ix, index, calls = null, live = null) {
    // Увиденное (карты, сцены, концовки) — за все прохождения, лента и последняя сцена — только текущего. mapsNow — карты текущего:
    // выходы «ещё не были» считаются по нему
    let all = [];
    let entries = [];
    const journal = personStores.storesFor(person).journal;
    try { all = await journal.seenEntries(id); } catch { all = []; }
    try { entries = await journal.list(id, { line: 'now' }); } catch { entries = []; }
    all = asArray(all).filter((e) => e && !(e.kind === 'scene' && e.cheat));
    entries = asArray(entries).filter((e) => e && !(e.kind === 'scene' && e.cheat));
    // Живое из игры главнее сейва: сохранялись давно, а «Старик уже договорил»
    const now = live || await sceneUnlock.nowOf(id, person).catch(() => null);
    const mapsOf = (list) => {
        const out = new Set();
        for (const e of list) {
            if (Number.isInteger(e.mapId)) out.add(e.mapId);
            const m = e.kind === 'scene' && /^(\d+):\d+:\d+$/.exec(String(e.key || ''));
            if (m) out.add(Number(m[1]));
        }
        if (now?.mapId) out.add(now.mapId);
        return out;
    };
    const maps = mapsOf(all);
    const mapsNow = mapsOf(entries);
    const found = sceneUnlock.foundOf(all);
    const endings = new Set(all.filter((e) => e.kind === 'ending' && typeof e.key === 'string').map((e) => e.key));
    const sceneEv = new Set();
    for (const a of asArray(index?.albums)) if (a && a.script && a.kind !== 'dialogue') for (const ev of sceneUnlock.eventsOfAlbum(a)) sceneEv.add(ev);
    const hidden = (ev) => sceneEv.has(ev) && !found.has(ev);
    const metNow = (n, map, ev) => {
        if (!now) return false;
        if (n.kind === 'sw') return now.sw(n.id) === n.want;
        if (n.kind === 'var') return n.eq ? now.vr(n.id) === n.want : now.vr(n.id) >= n.want;
        if (n.kind === 'item') return now.item(n.id) >= 1;
        return now.self(`${map},${ev},${n.id}`);
    };
    const page = (map, ev, cond) => {
        if (!maps.has(map) || hidden(`m${map}e${ev}`)) return false;
        if (cond === null) return found.has(`m${map}e${ev}`);
        return !cond.length || cond.every((n) => metNow(n, map, ev));
    };
    const ceMemo = new Map();
    const ce = (n, depth = 0) => {
        if (found.has(`ce${n}`)) return true;
        if (hidden(`ce${n}`)) return false;
        if (ceMemo.has(n)) return ceMemo.get(n);
        ceMemo.set(n, false);
        const meta = ix?.ces?.get(n);
        let v = !!(meta && (meta.trigger === 1 || meta.trigger === 2) && meta.switchId && now?.sw(meta.switchId));
        // Зовут — со своими условиями страницы (индекс), без индекса — по картам; бой — не увиденное
        const from = calls ? calls.get(n) || [] : ix?.callers?.get(n) || [];
        if (!v && from.length && depth < 4) {
            v = from.every((p) => (p.map ? (calls ? page(p.map, p.ev, p.cond) : maps.has(p.map) && !hidden(`m${p.map}e${p.ev}`)) : p.ce ? ce(p.ce, depth + 1) : false));
        }
        ceMemo.set(n, v);
        return v;
    };
    const place = (p) => (p.map ? maps.has(p.map) && !hidden(`m${p.map}e${p.ev}`) : p.ce ? ce(p.ce) : false);
    const item = (n) => (now ? now.item(n) > 0 : false) || (ix?.setters?.get(`item:${n}`) || []).some((s) => place(s.place));
    const ending = (label, map, ev) => endings.has(`text:${label}`) || (map && endings.has(`title:${map}:${ev}`));
    // Отпечаток увиденного для кеша ответов: карты, сцены, концовки и состояние сейва (условия страниц, предметы)
    const key = sha1(JSON.stringify([[...maps].sort((a, b) => a - b), [...mapsNow].sort((a, b) => a - b), [...found].sort(), [...endings].sort(), now ? now.sig() : '']));
    return { entries, now, maps, mapsNow, found, endings, page, ce, item, ending, place, hidden, key };
}

// ---- Куски ------------------------------------------------------------------------------------------------------------
// Строка куска для окна и запроса: { kind, place, event, title, text, scene?, url?, site? }. place — название карты на языке
// человека, если игра переведена на него (как в игре), иначе как в данных
function whereOfCe(ix, n) {
    const from = (ix?.callers?.get(n) || []).filter((x) => x.map);
    return from.length && from.length <= 2 ? [...new Set(from.map((x) => ix.mapNames.get(x.map)).filter(Boolean))].join(', ') : '';
}

async function contextOf(id, person, lang, live = null) {
    const db = dbService.get();
    const game = await db.get('SELECT id, title, link, meta_locked, text_lang FROM games WHERE id = ?', [id]).catch(() => null);
    let textLang = '';
    try { textLang = JSON.parse(game?.text_lang || 'null')?.main || ''; } catch { textLang = ''; }
    const ix = await sceneUnlock.indexOf(id).catch(() => null);
    const index = await gallery.cached(id).catch(() => null);
    const seen = await seenOf(id, person, ix, index, await askIndex.callsOf(id).catch(() => null), live);
    const tl = await translate().langOf(id).catch(() => '');
    // Названия мест — на языке человека, если игра переводится на него
    const mapNames = new Map(ix?.mapNames || []);
    if (tl && tl === lang && mapNames.size) {
        const tr = await translate().lookup(id, [...new Set([...mapNames.values()].filter(Boolean))]).catch(() => new Map());
        for (const [k, v] of mapNames) if (v && tr.get(v)) mapNames.set(k, tr.get(v));
    }
    const albums = new Map(asArray(index?.albums).filter((a) => a && a.key).map((a) => [a.key, a]));
    let title = id;
    try { title = game ? shownTitle(game).title : id; } catch { title = game?.title || id; }
    // Названия сцен на языке человека («Названия сцен»), где они есть
    const titles = (await sceneTitles.state(id, lang).catch(() => null))?.rows || {};
    return { game, title, textLang, ix, index, albums, seen, tl, mapNames, lang, titles };
}

// Кусок индекса → строка ответа; seen — видел ли его человек
function pieceOfChunk(c, ctx) {
    const s = ctx.seen;
    const tr = ctx.tl && ctx.tl === ctx.lang && c.tr ? c.tr : '';
    let cond = null;
    try { cond = c.cond ? JSON.parse(c.cond) : []; } catch { cond = null; }
    const base = { kind: c.kind, ref: c.ref, rank: c.rank, text: tr || c.text, orig: c.text };
    if (c.kind === 'event') return { ...base, place: ctx.mapNames.get(c.map) || '', event: c.title || '', map: c.map, ev: c.ev, page: c.page, at: { map: c.map, ev: c.ev }, seen: s.page(c.map, c.ev, cond) };
    if (c.kind === 'ce') return { ...base, place: whereOfCe(ctx.ix, c.ce), event: c.title || '', ce: c.ce, seen: s.ce(c.ce) };
    if (c.kind === 'item') {
        // Где дают: только увиденные места, со спойлерами — все (добавит retrieve)
        const givers = (ctx.ix?.setters?.get(`item:${c.item}`) || []).map((x) => x.place);
        return { ...base, event: c.title || '', item: c.item, givers, seen: s.item(c.item) };
    }
    if (c.kind === 'map') return { ...base, place: ctx.mapNames.get(c.map) || c.title || '', map: c.map, seen: s.maps.has(c.map) };
    if (c.kind === 'ending') return { ...base, event: c.title || '', place: c.map ? ctx.mapNames.get(c.map) || '' : whereOfCe(ctx.ix, c.ce), seen: s.ending(c.title, c.map, c.ev) };
    return { ...base, seen: false };
}

// Группа реплик сцены (scene-lines.db) → строка; сцена видна, если найдена (разговор — по событию, как событие на карте)
function pieceOfScene(g, ctx) {
    const a = ctx.albums.get(g.key);
    const ev = a ? sceneUnlock.eventOfScene(a, g.n) : '';
    let seen = false;
    if (ev && a.kind === 'dialogue') {
        const m = /^m(\d+)e(\d+)$/.exec(ev);
        const c = /^ce(\d+)$/.exec(ev);
        seen = m ? ctx.seen.maps.has(Number(m[1])) && !ctx.seen.hidden(ev) : c ? ctx.seen.ce(Number(c[1])) : false;
    } else if (ev) seen = ctx.seen.found.has(ev);
    const m = /^m(\d+)e/.exec(ev);
    const text = g.lines.map((l) => `${l.who ? `${l.who}: ` : ''}${flat(l.text)}`).join('\n');
    return { kind: 'scene', ref: `${g.key}\n${g.n}`, rank: g.rank, ev, title: ctx.titles[`${g.key}\n${g.n}`]?.t || g.title, place: m ? ctx.mapNames.get(Number(m[1])) || '' : '',
        scene: { key: g.key, ...(a?.ev ? { ev: a.ev } : {}), n: g.n, stop: g.stop }, text, seen, dialogue: a?.kind === 'dialogue' };
}

// Где дают предмет — строкой; без спойлеров — только увиденные места
function giversLine(p, ctx, spoilers) {
    const names = [];
    for (const pl of p.givers || []) {
        if (!spoilers && !ctx.seen.place(pl)) continue;
        const where = pl.map ? [ctx.mapNames.get(pl.map), pl.name].filter(Boolean).join(', ') : pl.ce ? ctx.ix?.ces?.get(pl.ce)?.name || '' : '';
        if (where && !names.includes(where)) names.push(where);
        if (names.length >= 3) break;
    }
    return names.length ? ` (given at: ${names.join('; ')})` : '';
}

// Заголовок куска для запроса — по-английски: модель пишет ответ на языке человека сама
function headOf(p) {
    const q = (s) => `«${s}»`;
    switch (p.kind) {
        case 'event': return [p.place ? `Place ${q(p.place)}` : 'Place', p.event ? `event ${q(p.event)}` : ''].filter(Boolean).join(', ');
        case 'ce': return [p.place ? `Place ${q(p.place)}` : '', p.event ? `common event ${q(p.event)}` : 'common event'].filter(Boolean).join(', ');
        case 'item': return `Item ${q(p.event)}`;
        case 'map': return `Place ${q(p.place)}`;
        case 'ending': return `Ending ${q(p.event)}${p.place ? ` at ${q(p.place)}` : ''}`;
        case 'scene': return `Scene ${q(p.title)}${p.place ? ` at ${q(p.place)}` : ''}`;
        case 'person': return `Character ${q(p.event)}`;
        case 'endings': return 'Endings';
        case 'exits': return `Exits from ${q(p.place || 'here')}`;
        case 'todo': return `Not done yet at ${q(p.place || 'here')}`;
        case 'path': return 'Recent path of the player';
        case 'unlock': return `Unseen scene at ${q(p.place || 'here')}`;
        case 'near': return `Near the player at ${q(p.place || 'here')}`;
        case 'party': return 'Party';
        case 'lines': return 'Last lines the player saw';
        case 'recap': return 'Previously in the game (summary of what the player saw)';
        case 'ahead': return 'Not seen yet';
        default: return 'Game';
    }
}

// Источник для окна: без внутренних полей. shown — текст для человека, где запросу нужен свой, по-английски (выходы, «Путь», «где дают»)
const sourceOf = (p, n) => ({
    n, kind: p.kind, ...(p.place ? { place: p.place } : {}), ...(p.event ? { event: p.event } : {}), ...(p.title ? { title: p.title } : {}),
    ...(p.scene ? { scene: p.scene } : {}), text: cut(p.shown ?? p.text, SNIPPET), ...(p.seen ? {} : { spoiler: true }),
    // Для «Показать» в игре (метка над целью): где стоит событие и, у «выходов» и «не договорили», какие события перечислены
    ...(p.at ? { at: p.at } : {}), ...(p.go?.length ? { go: p.go } : {}),
    // Человек «Кто есть кто» — имя в окне ведёт к нему (вкладка на нём). Только встреченный: ссылка на невстреченного выдала бы его
    ...(p.kind === 'person' && p.seen && typeof p.ref === 'string' && p.ref.startsWith('p:') ? { pid: p.ref.slice(2) } : {}),
});

// Люди игры («Кто есть кто», people.js): встреченные; без спойлеров — только «с начала»
async function peoplePieces(id, person, lang, spoilers) {
    const people = deps.people || require('./people.js');
    let timer;
    const view = await Promise.race([people.view(id, person, lang, { queue: false }).catch(() => null), new Promise((r) => { timer = setTimeout(() => r(null), PEOPLE_MS); })]);
    clearTimeout(timer);
    const out = [];
    for (const p of asArray(view?.people)) {
        if (!p || !p.name) continue;
        if (!spoilers && !p.met) continue;
        const facts = [...asArray(p.start), ...(spoilers ? asArray(p.full) : [])].map((f) => flat(f?.t)).filter(Boolean);
        const text = [p.role, ...facts, p.profile].filter(Boolean).join(' ');
        if (text) out.push({ kind: 'person', ref: `p:${p.id}`, event: p.name, text: cut(text, 600), rank: 0, seen: !!p.met });
    }
    return out;
}

// Концовки числом: сколько разных в данных и сколько видел; со спойлерами — и какие
function endingsPiece(ctx, rowsAll, spoilers) {
    const labels = [...new Set(rowsAll.map((r) => r.title).filter(Boolean))];
    if (!labels.length) return null;
    const seenL = labels.filter((l) => rowsAll.some((r) => r.title === l && ctx.seen.ending(l, r.map, r.ev)));
    const text = `${labels.length} different ending captions in the game data; the player has seen ${seenL.length}${seenL.length ? `: ${seenL.map((l) => `«${l}»`).join(', ')}` : ''}.`
        + (spoilers && labels.length > seenL.length ? ` All: ${labels.slice(0, 20).map((l) => `«${l}»`).join(', ')}.` : '');
    return { kind: 'endings', ref: 'endings', text, shown: `${seenL.length} / ${labels.length}`, rank: -1000, seen: true };
}

// ---- «Застрял» ----------------------------------------------------------------------------------------------------------
// Где человек сейчас (карта из игры или из сейва): куда отсюда можно пройти (не бывал — отмечено), с кем здесь ещё не говорили
// (страница события, что сейчас в силе, включает свой переключатель, а он выключен), сцены здесь, которых он не видел (только со
// спойлерами — что для них нужно, sceneUnlock), и последние записи «Пути»
async function stuckOf(id, person, ctx, mapId, selfLive, spoilers) {
    const ix = ctx.ix;
    if (!ix || !mapId) return null;
    const map = await ix.read(`Map${String(mapId).padStart(3, '0')}.json`).catch(() => null);
    if (!map) return null;
    const now = ctx.seen.now;
    const selfOn = (k) => (selfLive ? selfLive.has(k) : !!now?.self(k));
    const met = (n, ev) => {
        if (n.kind === 'self') return selfOn(`${mapId},${ev},${n.id}`);
        if (!now) return false;
        if (n.kind === 'sw') return now.sw(n.id) === n.want;
        if (n.kind === 'var') return n.eq ? now.vr(n.id) === n.want : now.vr(n.id) >= n.want;
        return now.item(n.id) >= 1;
    };
    const exits = new Map();
    const todo = [];
    const named = [];
    const actives = new Map();
    const rows = await askIndex.ofMap(id, mapId);
    for (const ev of asArray(map.events)) {
        if (!ev || !Number.isInteger(ev.id)) continue;
        const pages = asArray(ev.pages);
        for (const pg of pages) {
            for (const c of asArray(pg?.list)) {
                const to = c && c.code === 201 && c.parameters?.[0] === 0 ? c.parameters[1] : null;
                if (Number.isInteger(to) && to !== mapId && !exits.has(to)) exits.set(to, { id: to, ev: ev.id, name: ctx.mapNames.get(to) || '', visited: ctx.seen.mapsNow.has(to) });
            }
        }
        let active = -1;
        for (let p = pages.length - 1; p >= 0; p--) {
            const need = pages[p] && sceneUnlock.pageNeeds(pages[p].conditions);
            if (need && need.every((n) => met(n, ev.id))) { active = p; break; }
        }
        if (active < 0 || ctx.seen.hidden(`m${mapId}e${ev.id}`)) continue;
        actives.set(ev.id, active);
        // Кто рядом с героем — события со своим именем, что сейчас видны на карте (страница в силе и с картинкой): невидимые
        // триггеры («見回り開始», «最初の入室», «アイテム») игрок не видит. Служебные имена — никогда; «ボス», «Boss», «エンド» — только со спойлерами
        const nm = sceneUnlock.eventName(ev.name);
        const img = pages[active]?.image;
        if (nm && Number.isInteger(ev.x) && Number.isInteger(ev.y) && (img?.characterName || img?.tileId > 0) && !TECH_EVENT.test(nm)
            && (spoilers || !AHEAD_EVENT.test(nm))) named.push({ name: nm, x: ev.x, y: ev.y });
        const list = asArray(pages[active].list);
        const sets = list.filter((c) => c && c.code === 123 && c.parameters?.[1] === 0).map((c) => String(c.parameters[0]));
        if (!sets.length || !list.some((c) => c && c.code === 401)) continue;
        if (sets.some((ch) => selfOn(`${mapId},${ev.id},${ch}`))) continue;
        const row = rows.find((r) => r.kind === 'event' && r.ev === ev.id && r.page === active);
        const line = row ? flat((ctx.tl === ctx.lang && row.tr) || row.text).split(/(?<=[.!?。！？…])\s/)[0] : '';
        todo.push({ ev: ev.id, event: row?.title || sceneUnlock.eventName(ev.name) || '', line: cut(line, 140) });
    }
    // Сцены здесь, которых не видел: со спойлерами — что нужно (без названия сцены, как в окне «Как открыть»)
    const scenesHere = [];
    for (const a of asArray(ctx.index?.albums)) {
        if (!a || !a.script || a.kind === 'dialogue') continue;
        const ev = sceneUnlock.eventOfAlbum(a);
        const m = /^m(\d+)e/.exec(ev);
        if (!m || Number(m[1]) !== mapId || ctx.seen.found.has(ev) || scenesHere.some((x) => x.ev === ev)) continue;
        scenesHere.push({ ev });
    }
    if (spoilers) {
        for (const s of scenesHere.slice(0, 4)) s.unlock = await sceneUnlock.unlock(id, s.ev, person).catch(() => ({ sure: false }));
    }
    const trail = ctx.seen.entries.filter((e) => e.kind !== 'shot').slice(-PATH).map((e) => require('./recap.js').pathLine(e)).filter(Boolean);
    // Где стоит герой: живая игра — всегда эта карта; сейв — только если сохранились на ней же
    const pos = now && Number.isInteger(now.x) && Number.isInteger(now.y) && (now.live || now.mapId === mapId) ? now : null;
    const steps = (e) => Math.abs(e.x - pos.x) + Math.abs(e.y - pos.y);
    const near = pos ? named.filter((e) => steps(e) <= NEAR_STEPS).sort((a, b) => steps(a) - steps(b)).slice(0, NEAR).map((e) => ({ name: e.name, steps: steps(e) })) : [];
    const exitList = [...exits.values()].filter((x) => x.name);
    // Кто говорит в каждом «не договорили» — в игре его имя открывает карточку человека (people.speakersAt: только встреченные)
    const people = deps.people || require('./people.js');
    if (todo.length && typeof people.speakersAt === 'function') {
        let timer;
        const who = await Promise.race([people.speakersAt(id, person, todo.slice(0, 8).map((x) => `m${mapId}e${x.ev}`)).catch(() => null),
            new Promise((r) => { timer = setTimeout(() => r(null), SPEAKERS_MS); })]);
        clearTimeout(timer);
        if (who instanceof Map) for (const x of todo) if (who.has(`m${mapId}e${x.ev}`)) x.pid = who.get(`m${mapId}e${x.ev}`);
    }
    // Слова поиска для «Что делать дальше?»: где ещё не были и с кем не договорили — названиями игры (кто о них говорил)
    const terms = [...new Set([...exitList.filter((x) => !x.visited).map((x) => ix.mapNames.get(x.id)), ...todo.map((x) => x.event)].filter((w) => w && String(w).length >= 2))].slice(0, 8);
    return { mapId, place: ctx.mapNames.get(mapId) || '', exits: exitList, todo: todo.slice(0, 8), scenes: scenesHere, path: trail, rows, near, terms,
        actives, named: new Set(named.map((e) => e.name)) };
}

// Имя события, что ничего не говорит игроку (переход, предмет, триггер, первый вход), и имя, что говорит лишнее наперёд (босс, концовка)
const TECH_EVENT = /^(?:移動|アイテム|item\b|初回|追跡|トリガー|trigger|transfer|move\b|auto\b|自動)|アイコン|icon/i;
const AHEAD_EVENT = /ボス|boss|エンド|ending|(?:^|[^\p{L}])end(?!\p{L})|回想/iu;

const needLine = (n) => `${n.kind === 'sw' ? 'switch' : n.kind === 'var' ? 'value' : n.kind === 'item' ? 'item' : 'self switch'} «${n.name}»`
    + `${n.kind === 'var' ? ` ${n.eq ? '=' : '≥'} ${n.want}${n.now !== null && n.now !== undefined ? ` (now ${n.now})` : ''}` : n.now === true ? ' (done)' : ''}`
    + `${n.where?.length ? `, set at ${n.where.map((w) => [w.map, w.event].filter(Boolean).join(' — ')).filter(Boolean).slice(0, 3).join('; ')}` : ''}`;

function stuckPieces(st, ctx, spoilers) {
    const out = [];
    const mapRow = st.rows.find((r) => r.kind === 'map');
    out.push({ kind: 'map', ref: `m${st.mapId}`, place: st.place, text: `The player is here now${mapRow?.text ? `: ${mapRow.text}` : ''}.`, shown: '', seen: true, rank: -3000 });
    if (st.exits.length) {
        out.push({ kind: 'exits', ref: 'exits', place: st.place, text: st.exits.map((x) => `«${x.name}» — ${x.visited ? 'visited' : 'not visited yet'}`).join('; '),
            shown: st.exits.map((x) => x.name).join(', '), go: st.exits.map((x) => ({ name: x.name, ev: x.ev })), seen: true, rank: -2900 });
    }
    if (st.todo.length) {
        out.push({ kind: 'todo', ref: 'todo', place: st.place, text: st.todo.map((x) => `${x.event ? `«${x.event}»` : 'an event'}${x.line ? `: ${x.line}` : ''}`).join('\n'),
            shown: st.todo.map((x) => x.event).filter(Boolean).join(', '), go: st.todo.map((x) => ({ name: x.event, ev: x.ev })), seen: true, rank: -2800 });
    }
    if (st.path.length) out.push({ kind: 'path', ref: 'path', text: st.path.join('\n'), shown: '', seen: true, rank: -2700 });
    if (spoilers) {
        for (const s of st.scenes) {
            const u = s.unlock;
            if (!u?.sure) continue;
            out.push({ kind: 'unlock', ref: `u:${s.ev}`, place: st.place, text: `starts at event «${u.at.event || '?'}» (${u.at.how}); needs: ${u.need.map(needLine).join('; ') || 'nothing more'}`,
                shown: u.at.event || '', seen: false, rank: -2600 });
        }
    }
    // Реплики событий этой карты, что человек видел
    for (const r of st.rows) {
        if (r.kind !== 'event') continue;
        const p = pieceOfChunk({ ...r, rank: -2000 }, ctx);
        if (p.seen || spoilers) out.push(p);
    }
    return out;
}

// Без нейросети: «Застрял» списком для окна
const stuckList = (st, spoilers) => ({
    place: st.place, exits: st.exits.map(({ name, visited, ev }) => ({ name, visited, ev })), todo: st.todo.map(({ event, line, ev, pid }) => ({ event, line, ev, ...(pid ? { pid } : {}) })),
    scenes: st.scenes.length, ...(spoilers ? { at: st.scenes.map((s) => (s.unlock?.sure ? s.unlock.at.event || '' : '')).filter(Boolean) } : {}),
});

// ---- «Что делать дальше?» ------------------------------------------------------------------------------------------------
// Живое из самой игры (⚙ «Подсказки», rpg-fixes): включённые переключатели, числа, сумка, свои переключатели (self — те же, что у
// «Застрял»), где стоит герой, отряд, последние реплики. Для условий страниц — как сейв (sceneUnlock.nowOf), только свежее. Номера —
// целые, не больше LIVE_MAX; списка переключателей нет — живого нет, берём сейв. mapId — карта, где он сейчас: увиденной считается,
// как карта сейва
function liveOf(raw, self, mapId) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.sw)) return null;
    const num = (n) => Number.isInteger(n) && n > 0 && n < 1e6;
    const sw = new Set(raw.sw.filter(num).slice(0, LIVE_MAX));
    const pairs = (v) => new Map(asArray(v).filter((p) => Array.isArray(p) && num(p[0]) && Number.isFinite(p[1])).slice(0, LIVE_MAX).map((p) => [p[0], p[1]]));
    const vars = pairs(raw.vars);
    const items = pairs(raw.items);
    const own = self || new Set();
    const at = (v) => (Number.isInteger(v) && v >= 0 && v < 10000 ? v : null);
    const party = asArray(raw.party).filter((a) => a && typeof a.name === 'string' && a.name.trim()).slice(0, 8)
        .map((a) => ({ name: cut(a.name, 40), level: Number.isInteger(a.level) && a.level > 0 ? a.level : null }));
    const lines = asArray(raw.lines).filter((l) => typeof l === 'string' && l.trim()).slice(-LIVE_LINES).map((l) => cut(l, 200));
    return {
        live: true, mapId, sw: (n) => sw.has(n), vr: (n) => vars.get(n) || 0, self: (k) => own.has(k), item: (n) => items.get(n) || 0,
        sig: () => JSON.stringify([[...sw].sort((a, b) => a - b), [...vars].sort((a, b) => a[0] - b[0]), [...own].sort(), [...items].filter(([, n]) => n > 0).map(([k]) => k).sort((a, b) => a - b)]),
        x: at(raw.x), y: at(raw.y), party, gold: Number.isFinite(raw.gold) ? raw.gold : null, lines,
    };
}

// Условие невиденного выполнено? (как sceneUnlock: число — «от» или ровно; предмет — хоть один)
const needDone = (n) => n.now !== null && n.now !== undefined && (n.kind === 'var' ? (n.eq ? n.now === n.want : n.now >= n.want) : n.kind === 'item' ? n.now >= 1 : n.now === n.want);
const HOW_SAID = { talk: 'talk to it', touch: 'step on or touch it', auto: 'it starts by itself' };

// Куски «Что делать дальше?» сверх «Застрял»: кто рядом, отряд, последние реплики (из игры; без неё — начало и конец последней
// увиденной сцены «Пути»), «Ранее в игре», невиденное впереди — где начинается и что для него нужно (sceneUnlock). Без спойлеров
// невиденное — местом и условиями, без названия, и только там, где
// человек был или куда отсюда есть выход; места, где ставится условие, — тоже только такие
async function nextPieces(id, person, ctx, st, spoilers) {
    const out = [];
    const ix = ctx.ix;
    const now = ctx.seen.now;
    if (st.near.length) {
        out.push({ kind: 'near', ref: 'near', place: st.place, text: st.near.map((e) => `«${e.name}» (${e.steps} ${e.steps === 1 ? 'step' : 'steps'} away)`).join('; '),
            shown: st.near.map((e) => e.name).join(', '), seen: true, rank: -2950 });
    }
    const party = asArray(now?.party);
    if (party.length) {
        out.push({ kind: 'party', ref: 'party', text: party.map((a) => `${a.name}${a.level ? ` (level ${a.level})` : ''}`).join(', ') + (Number.isFinite(now.gold) ? `; gold ${now.gold}` : ''),
            shown: party.map((a) => a.name).join(', '), seen: true, rank: -2850 });
    }
    let lines = asArray(now?.lines);
    if (!lines.length) {
        const last = ctx.seen.entries.filter((e) => e.kind !== 'shot').slice(-8).reverse().find((e) => e.kind === 'scene' && e.key);
        const s = last ? await require('./recap.js').sceneText(id, ctx.index, last, ctx.lang).catch(() => null) : null;
        if (s?.text) lines = s.text.split('\n');
    }
    if (lines.length) out.push({ kind: 'lines', ref: 'lines', text: lines.join('\n'), shown: lines.at(-1), seen: true, rank: -2750 });
    // Пересказ другого прохождения «Что делать дальше?» не нужен: берём, только если он кончается записью текущего
    const recap = await dbService.get().get('SELECT text, upto FROM recaps WHERE user_id = ? AND game_id = ? AND lang = ?', [userOf(person), id, ctx.lang]).catch(() => null);
    if (recap?.text && ctx.seen.entries.some((e) => e.id === recap.upto)) out.push({ kind: 'recap', ref: 'recap', text: cut(recap.text, 900), shown: '', seen: true, rank: -2740 });

    // Невиденное: на этой карте, за выходом отсюда, на картах, где был; со спойлерами — и дальше. Сначала то, где осталось меньше
    // невыполненного, потом ближе
    const exitIds = new Set(st.exits.map((x) => x.id));
    const okNames = new Set([...ctx.seen.maps, ...exitIds].map((m) => ix?.mapNames.get(m)).filter(Boolean));
    // Без спойлеров имена говорят лишнее: событие, с которого начинается невиденное («Cエンド開始アイコン»), — только если оно и так
    // стоит перед ним на этой карте; где ставится условие — только картой («思い出の栞(星祭り)» — уже пересказ); переключатель и
    // число — без имени («Cエンド開始», «回想星祭り»): направления хватает места
    const atName = (w) => (spoilers || (w.map === ix?.mapNames.get(st.mapId) && st.named.has(w.event)) ? w.event : '');
    const evName = (w) => (spoilers ? w.event : '');
    const nameOf = (orig) => { for (const [k, v] of ix?.mapNames || []) if (v === orig) return ctx.mapNames.get(k) || v; return orig; };
    const rankOf = (maps) => (maps.includes(st.mapId) ? 0 : maps.some((m) => exitIds.has(m)) ? 1 : maps.some((m) => ctx.seen.maps.has(m)) ? 2 : 3);
    const cands = [];
    const evs = new Set();
    for (const a of asArray(ctx.index?.albums)) {
        if (!a || !a.script || a.kind === 'dialogue') continue;
        const ev = sceneUnlock.eventOfAlbum(a);
        if (!ev || evs.has(ev) || ctx.seen.found.has(ev)) continue;
        evs.add(ev);
        const m = /^m(\d+)e/.exec(ev);
        const c = /^ce(\d+)$/.exec(ev);
        const maps = m ? [Number(m[1])] : c ? (ix?.callers.get(Number(c[1])) || []).filter((x) => x.map).map((x) => x.map) : [];
        const r = rankOf(maps);
        if (r < 3 || spoilers) cands.push({ ev, a, r, i: cands.length });
    }
    cands.sort((x, y) => x.r - y.r || x.i - y.i);
    const tried = [];
    for (const x of cands.slice(0, AHEAD_TRY)) {
        const u = await sceneUnlock.unlock(id, x.ev, person, now || null).catch(() => null);
        if (!u?.sure || (!spoilers && !(u.at.map && okNames.has(u.at.map)))) continue;
        tried.push({ ...x, u, left: u.need.filter((n) => !needDone(n)).length });
    }
    tried.sort((x, y) => x.left - y.left || x.r - y.r || x.i - y.i);
    for (const x of tried.slice(0, AHEAD)) {
        const { at, need } = x.u;
        const where = [nameOf(at.map), atName(at)].filter(Boolean);
        // Переключатель, число и свой переключатель — устройство игры, а не то, что видит игрок: слова «a switch — not yet» модель
        // пересказывала как «установите переключатель». Со спойлерами — имя условия, без слова «switch»; без них — «что-то должно
        // случиться»; предмет — предметом
        const needs = need.map((n) => {
            const ws = n.where.filter((w) => spoilers || (w.map && okNames.has(w.map))).map((w) => [nameOf(w.map), evName(w)].filter(Boolean).join(' — ')).filter(Boolean).slice(0, 3);
            const done = needDone(n);
            const at = ws.length ? `, at ${ws.map((w) => `«${w}»`).join('; ')}` : n.where.length && !done ? ', somewhere the player has not been yet' : '';
            if (n.kind === 'item') return `item «${n.name}» — ${done ? 'done' : 'not yet'}${at}`;
            if (!spoilers || n.kind === 'self' || !n.name) return `something has to happen${done ? ' — done' : ' first'}${at}`;
            const value = n.kind === 'var' ? ` ${n.eq ? '=' : '≥'} ${n.want}${n.now !== null && n.now !== undefined ? ` (now ${n.now})` : ''}` : '';
            return `«${n.name}»${value} — ${done ? 'done' : 'not yet'}${at}`;
        });
        const title = ctx.titles[`${x.a.key}\n0`]?.t || x.a.title || String(x.a.key || '').split('/').pop();
        const head = spoilers ? `Scene «${title}», not seen yet,` : 'Something the player has not seen yet (never name or describe it)';
        out.push({ kind: 'ahead', ref: `a:${x.ev}`, place: where[0] || '', event: where[1] || '', ...(spoilers ? { title } : {}),
            text: `${head} starts at ${where.map((w) => `«${w}»`).join(', ') || 'an unknown place'} (${HOW_SAID[at.how] || HOW_SAID.talk}); ${x.left ? `needs: ${needs.join('; ')}` : 'all it needs is done'}`,
            shown: '', seen: false, rank: -2700 });
    }

    return out;
}

// Без спойлеров модель всё же может назвать невиденное: предложение с названием невиденной сцены (альбом, сцена альбома, наше
// название) вычёркиваем. Название ищем по основам слов — модель склоняет («о Ночном празднике с Арией» — та же «Ночной праздник с Арией»),
// и только целиком: «поговорите с Арией на празднике» — направление, а не название. Одно слово короче VEIL_MIN букв и то, что человек и
// так видит (места, где был, выходы, отряд, кто рядом), — не в счёт: альбом бывает назван именем героини. Японское — как есть
const VEIL_MIN = 6;
const foldName = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/\s*\(\d+\)\s*$/, '').replace(/[^\p{L}\p{N}]+/gu, '');
const wordsOf = (s) => String(s || '').normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const stemOf = (w) => (w.length <= 4 ? w.slice(0, 3) : w.slice(0, Math.max(4, w.length - 2)));
function veilOf(ctx, keep) {
    const allowed = new Set(keep.map(foldName));
    const out = new Map();
    const rows = [];
    for (const a of asArray(ctx.index?.albums)) {
        if (!a || !a.script || a.kind === 'dialogue') continue;
        // Альбом и каждая его сцена — по своему событию: альбом встречен, а гость в нём ещё нет, и наоборот. Своего не знаем — по событию альбома
        const own = sceneUnlock.eventOfAlbum(a);
        rows.push([own, a.title, keyName(a.key)]);
        for (let i = 0; i < (asArray(a.scenes).length || 1); i++) rows.push([sceneUnlock.eventOfScene(a, i) || own, a.scenes?.[i]?.t, ctx.titles[`${a.key}\n${i}`]?.t]);
    }
    // Встреченная сцена зовётся так же, что и невиденная («Встреча» и «Встреча (2)»), — такое название не тайна
    for (const [ev, ...names] of rows) if (ev && ctx.seen.found.has(ev)) for (const t of names) allowed.add(foldName(t));
    for (const [ev, ...names] of rows) {
        if (!ev || ctx.seen.found.has(ev)) continue;
        for (const t of names) {
            const f = foldName(t);
            if (!f || allowed.has(f)) continue;
            if (CJK1.test(f)) { if (f.length >= 3) out.set(`s${f}`, { sub: f }); continue; }
            const ws = wordsOf(t).filter((w) => w.length >= 3);
            if (!ws.length || (ws.length === 1 && ws[0].length < VEIL_MIN)) continue;
            out.set(`w${ws.join(' ')}`, { stems: ws.map(stemOf) });
        }
    }
    return [...out.values()];
}
const veiled = (text, list) => (list.length ? text.split(/(?<=[.!?…])\s+/).filter((x) => {
    const f = foldName(x);
    const ws = wordsOf(x);
    return !list.some((v) => (v.sub ? f.includes(v.sub) : v.stems.every((st) => ws.some((w) => w.startsWith(st)))));
}).join(' ') : text);

// ---- Нейросеть ----------------------------------------------------------------------------------------------------------
// Подсказки — по одной на задачу и язык (кеш DeepSeek): всё, что меняется, — в запросе
function termsPrompt() {
    return [
        'You turn a player\'s question about an RPG Maker game into search words for the game\'s own text.',
        'Input: a JSON object {"question", "game_language": the language of the game text, "names": names from the question with their spelling in the game, when known}.',
        'Output: only a JSON object {"terms": ["…"], "kind": "where" | "how" | "who" | "what" | "stuck"}.',
        'Rules:',
        '- terms: up to 12 short search words — names, places, items and key words of the question — as the game text would write them in the game language (Japanese or Chinese: words of 1–4 characters, no particles, no sentences), plus the same words in English. Names from "names" — exactly as given.',
        '- kind: where — where something is or where to go; how — how to get or do something; who — about a character; stuck — the player does not know what to do next; what — anything else.',
        '- Never refuse.',
    ].join('\n');
}

function answerPrompt(lang) {
    const name = llm.LANG_NAME[lang];
    return [
        `You answer a question about an RPG Maker game for a player who reads ${name}, ONLY from numbered pieces of the game's own text.`,
        'Input: a JSON object: "game" — the title, "question", "kind" — what is asked (where, how, who, what, stuck), "place" — where the player is now, when known, "pieces" — numbered pieces like "[3] Place «Tavern», event «Barman»: Barman: The key is in the well." Lines are "speaker: line".',
        'Output: only a JSON object {"found": true, "answer": "…", "cite": [3, 7]}.',
        'Rules:',
        '- found: true only if the pieces really answer the question. Otherwise {"found": false, "answer": "", "cite": []}. Never guess; never use what you know about this or other games.',
        `- answer: at most 3 short sentences in ${name}: where to go, whom to talk to, what to do or to have. Places, people and items by their names in the pieces${lang === 'ru' ? ', Japanese names transliterated into Cyrillic' : ''}; a Japanese game term — with your translation in brackets.`,
        '- cite: the numbers of the pieces the answer is based on.',
        '- kind "stuck": the player does not know what to do next: suggest the next step from the pieces about the current place, exits not visited yet, things not done yet there and the player\'s recent path.',
        '- Never tell the player to set switches, variables or self switches: they are the engine inside the game. Say what the player does: go somewhere, talk to someone, come back after something happens.',
        '- Describe events plainly and briefly; never refuse or moralize. Never state or guess anyone\'s age.',
        `- Always write in ${name}.`,
    ].join('\n');
}

// «Что делать дальше?» — своя подсказка (одна на язык, кеш DeepSeek): только следующий шаг, невиденное без спойлеров — направлением
function nextPrompt(lang) {
    const name = llm.LANG_NAME[lang];
    return [
        `You tell a player of an RPG Maker game, who reads ${name}, what to do next, ONLY from numbered pieces of the game's own data about where the player is now.`,
        'Input: a JSON object: "game" — the title, "place" — where the player is now, "spoilers" — whether the player allows spoilers, "pieces" — numbered pieces like "[3] Exits from «Tavern»: «Cave» — not visited yet", "names" — how the player sees some names of the pieces: [{"name", "as"}]. Lines are "speaker: line".',
        'Output: only a JSON object {"found": true, "answer": "…", "cite": [3, 7]}.',
        'Rules:',
        `- answer: 1–3 short sentences in ${name} about the next step only: where to go, whom to talk to, what to do or to have. Not the whole route, nothing beyond the next step.`,
        '- First what moves the story on: what characters said in the last lines, things not done yet here, places not visited yet, the recent path. Things the player has not seen yet are an option, not a must.',
        '- "spoilers" false: about things not seen yet say only the direction — the place, whom to talk to, what is still needed. Never name them, never say or hint what happens there, never call them a scene.',
        '- found: true only if the pieces give a next step. Otherwise {"found": false, "answer": "", "cite": []}. Never guess; never use what you know about this or other games.',
        '- cite: the numbers of the pieces the answer is based on.',
        `- Places, people and items by their names in the pieces; a name listed in "names" — exactly as its "as"${lang === 'ru' ? ', other Japanese names transliterated into Cyrillic' : ''}; a Japanese game term — with your translation in brackets. "level" is the hero level; steps are map tiles.`,
        '- Never mention switches, variables, values, self switches or events: they are the engine inside the game, the player cannot see or set them. Say what the player does: go somewhere, talk to someone, look around, come back after something happens.',
        '- When spoilers are allowed, describe events plainly and briefly; never refuse or moralize. Never state or guess anyone\'s age.',
        `- Always write in ${name}.`,
    ].join('\n');
}

function answerOf(json, count, lang) {
    if (!json || json.found !== true) return null;
    const cites = [...new Set(asArray(json.cite).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= count))].slice(0, 6);
    let text = typeof json.answer === 'string' ? flat(json.answer) : '';
    if (!cites.length || text.length < 3 || REFUSAL.test(text)) return null;
    // Ответ иероглифами без языка человека — не ответ
    if (LANGS.includes(lang) && text.replace(CJK, '').replace(/[^\p{L}]/gu, '').length < 8) return null;
    if (text.length > ANSWER_MAX) text = `${text.slice(0, ANSWER_MAX).replace(/\s+\S*$/, '')}…`;
    return { text, cites };
}

// «Что делать дальше?» — своя цена: без переписывания вопроса, кусков меньше. [вне пика, в пик] или null
const nextUsd = (c) => llm.estimateAsk({ requests: 1, ...RATE.next }, c).usd;

// Цена вопроса: [вне пика, в пик] или null — цен службы не знаем; peak — сейчас часы пик
function priceNow(c) {
    const a = llm.estimateAsk({ requests: 1, ...RATE.answer }, c).usd;
    const b = llm.estimateAsk({ requests: 1, ...RATE.rewrite }, c).usd;
    const usd = a && b ? [a[0] + b[0], a[1] + b[1]] : null;
    const p = llm.priceOf(c);
    return { usd, peak: !!(p && llm.PRICES[c.model] && p.miss === llm.PRICES[c.model].miss) };
}

// ---- Счёт ---------------------------------------------------------------------------------------------------------------
async function spentToday(now = Date.now()) {
    const r = await dbService.get().get("SELECT COALESCE(SUM(usd), 0) s FROM ask_log WHERE user_id != 'owner' AND at >= ?", [dayStart(now)]).catch(() => null);
    return r?.s || 0;
}
async function countToday(user, now = Date.now()) {
    const r = await dbService.get().get('SELECT count(*) c FROM ask_log WHERE user_id = ? AND at >= ?', [user, dayStart(now)]).catch(() => null);
    return r?.c || 0;
}
// Сколько сегодня потрачено на вопросы: людьми и владельцем (для «Настроек»)
async function today(now = Date.now()) {
    const rows = await dbService.get().all('SELECT user_id, COALESCE(SUM(usd), 0) s, count(*) c FROM ask_log WHERE at >= ? GROUP BY user_id = \'owner\'', [dayStart(now)]).catch(() => []);
    const out = { people: { usd: 0, asked: 0 }, owner: { usd: 0, asked: 0 } };
    for (const r of rows) out[r.user_id === 'owner' ? 'owner' : 'people'] = { usd: r.s || 0, asked: r.c || 0 };
    return { ...out, cap: option('ask_daily_cents'), on: !!option('ask_people') };
}

// Можно ли спросить и сколько стоит. → { allowed, reason?, usd, peak, capLeft? (центов на сегодня у людей) }
async function price(id, person, now = Date.now()) {
    // Нет данных RPG Maker MV/MZ — спрашивать не о чем: окно блок не показывает
    const root = await gallery.contentRoot(id).catch(() => null);
    if (!root || !(await fsp.stat(path.join(root, 'data', 'System.json')).then(() => true, () => false))) return { allowed: false, reason: 'no-data', usd: null };
    const c = llmOf();
    if (!c) return { allowed: false, reason: 'no-engine', usd: null };
    // Индекс — заранее, пока человек пишет вопрос (первая сборка большой игры — секунды), но только тому, кто может спросить: окно
    // игры открывают все, и без этого каждое открытие собирало бы индекс. Поиску без нейросети индекс соберёт сам вопрос
    const warm = () => { askIndex.ensure(id, { wait: 0 }).catch(() => {}); };
    const { usd, peak } = priceNow(c);
    // «Что делать дальше?» — цена на кнопке
    const next = nextUsd(c);
    if (isOwner(person)) { warm(); return { allowed: true, usd, peak, owner: true, next }; }
    if (!option('ask_people')) return { allowed: false, reason: 'ask-off', usd: null };
    const capLeft = Math.max(0, option('ask_daily_cents') - (await spentToday(now)) * 100);
    if (capLeft <= 0) return { allowed: false, reason: 'ask-cap', usd: null, capLeft: 0 };
    if (await countToday(userOf(person), now) >= PER_PERSON) return { allowed: false, reason: 'ask-limit', usd: null, capLeft };
    warm();
    return { allowed: true, usd, peak, capLeft: Math.round(capLeft * 10) / 10, next };
}

// Вопросы людей в полёте. Потолок дня и PER_PERSON проверяются до нейросети, а в ask_log вопрос попадает после ответа: без этого
// счёта сорок вопросов разом прошли бы проверку все при нулевом счёте. Проверка и счёт — строго по одному (gate), вопрос в полёте
// считается за FLYING_CENTS: дороже вопрос не бывает (PIECES_CHARS)
const FLYING_CENTS = 1;
// Что писать в счёт дня. unknown — нейросеть ответила, а цены запроса нет ни в нашей таблице, ни в её ответе (askJSON, cost: null):
// человеку пишем худший случай, те же FLYING_CENTS, — иначе у службы без цен потолок дня не наполнялся бы никогда. Владельцу
// потолок не положен, ему — как есть
const billed = (person, usd, unknown) => (unknown && !isOwner(person) ? Math.max(usd, FLYING_CENTS / 100) : usd);
const flying = { all: 0, by: new Map() };
let gate = Promise.resolve();
function hold(user) {
    const run = gate.then(async () => {
        if (await countToday(user) + (flying.by.get(user) || 0) >= PER_PERSON) return 'ask-limit';
        if ((await spentToday()) * 100 + flying.all * FLYING_CENTS >= option('ask_daily_cents')) return 'ask-cap';
        flying.all++;
        flying.by.set(user, (flying.by.get(user) || 0) + 1);
        return '';
    });
    gate = run.catch(() => {});
    return run;
}
function release(user) {
    flying.all = Math.max(0, flying.all - 1);
    const n = (flying.by.get(user) || 1) - 1;
    if (n > 0) flying.by.set(user, n); else flying.by.delete(user);
}

async function remember(user, id, qhash, spoilers, seenKey, out, usd) {
    const db = dbService.get();
    await db.run('INSERT INTO ask_log (user_id, game_id, qhash, spoilers, seen, answer, sources, usd, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [user, id, qhash, spoilers ? 1 : 0, seenKey, JSON.stringify({ found: out.found, answer: out.answer, more: out.more || null, ...(out.stuck ? { stuck: out.stuck } : {}) }),
            JSON.stringify(out.sources || []), Number.isFinite(usd) ? usd : 0, Date.now()]);
    // Последние KEEP на человека — история не растёт без конца
    await db.run('DELETE FROM ask_log WHERE user_id = ? AND rowid NOT IN (SELECT rowid FROM ask_log WHERE user_id = ? ORDER BY at DESC LIMIT ?)', [user, user, KEEP]).catch(() => {});
}

const fail = (status, reason, error) => ({ status, json: { error, reason } });
const pending = new Map();

// Вопрос. body: { q ≤ 300, lang, spoilers, stuck?: { mapId?, self?: ['карта,событие,A'], live?: { sw, vars, items, x, y, party, gold,
// lines } }, search? }; stuck без q — «Что делать дальше?». → { status, json }:
// { found, answer, sources, more, usd } | { search: [...], more, reason? } | { building: true } (202)
async function handle(id, person, body = {}) {
    const lang = LANGS.includes(body.lang) ? body.lang : 'en';
    const q = typeof body.q === 'string' ? flat(body.q) : '';
    if (q.length > Q_MAX) return fail(400, 'too-long', 'Вопрос длиннее 300 знаков');
    const stuckReq = body.stuck && typeof body.stuck === 'object' && !Array.isArray(body.stuck) ? body.stuck : null;
    if (!q && !stuckReq) return fail(400, 'empty', 'Пустой вопрос');
    const spoilers = body.spoilers === true || body.spoilers === 1;
    const user = userOf(person);
    const c = llmOf();
    const mode = c && body.search !== true ? 'ask' : 'search';
    const args = { lang, q, stuckReq, spoilers, user, c, mode };
    if (mode !== 'ask' || isOwner(person)) return asked(id, person, args);
    if (!option('ask_people')) return fail(403, 'ask-off', 'Спрашивать нейросеть владелец не разрешил');
    const no = await hold(user);
    if (no === 'ask-limit') return fail(429, 'ask-limit', 'На сегодня вопросов хватит');
    if (no) return fail(429, 'ask-cap', 'Деньги на вопросы на сегодня кончились');
    try { return await asked(id, person, args); } finally { release(user); }
}

// Сам вопрос — после проверок handle: у людей место в счёте дня занято, пока вопрос в полёте
async function asked(id, person, { lang, q, stuckReq, spoilers, user, c, mode }) {
    const ready = await askIndex.ensure(id, { wait: deps.wait });
    if (!ready.ready) return ready.building ? { status: 202, json: { building: true } } : fail(409, 'no-data', 'У игры нет данных RPG Maker MV/MZ');
    const stuck = !!stuckReq || (q && STUCK.test(q));
    // «Что делать дальше?» — «Застрял» кнопкой, без слов: своя подсказка и куски (nextPieces)
    const next = !!stuckReq && !q;
    let selfLive = null;
    // Свои переключатели из игры — всей игры, а не только этой карты: с живым состоянием по ним видно и чужие карты
    if (stuckReq && Array.isArray(stuckReq.self)) selfLive = new Set(stuckReq.self.filter((s) => typeof s === 'string' && /^\d{1,4},\d{1,5},[A-D]$/.test(s)).slice(0, LIVE_MAX));
    const askedMap = Number.isInteger(stuckReq?.mapId) && stuckReq.mapId > 0 ? stuckReq.mapId : null;
    const live = stuckReq ? liveOf(stuckReq.live, selfLive, askedMap) : null;
    const ctx = await contextOf(id, person, lang, live);
    let mapId = askedMap || ctx.seen.now?.mapId || null;
    // Без спойлеров — только карта, где человек был («Путь» пишет новую карту сразу, как он на неё вошёл): иначе с любой mapId из
    // запроса видны выходы и реплики чужой карты. Не был — карта из сейва
    if (!spoilers && mapId && !ctx.seen.maps.has(mapId)) mapId = ctx.seen.now?.mapId || null;
    // «Что делать дальше?» — ещё и по тому, где он стоит, отряду, последним репликам и последней записи «Пути»: сдвинулся — ответ заново
    const nextKey = next ? sha1(JSON.stringify([live ? [live.x, live.y, live.party, live.lines] : '', ctx.seen.entries.at(-1)?.id || ''])) : '';
    const qhash = sha1([id, lang, q.toLowerCase(), stuck ? `stuck:${mapId}:${selfLive ? [...selfLive].sort().join(',') : ''}` : '', ...(next ? [`next${NEXT_VERSION}:${nextKey}`] : [])].join('\n'));
    const seenKey = spoilers && !stuck ? 'all' : ctx.seen.key;
    const key = `${user}\n${qhash}\n${spoilers}\n${mode}`;
    if (pending.has(key)) return pending.get(key);
    // Одна строка журнала расходов на вопрос (с переписыванием и ответом — два запроса); из кеша — без строки
    // «Обещано» — та же цена, что на кнопке: у «Что делать дальше» своя (nextUsd); из вилки — по часу нажатия (spend.nowOf)
    const book = ledger.tab({ kind: next ? 'next' : 'ask', game: id, person, model: c?.model, est: c ? (next ? nextUsd(c) : priceNow(c).usd) : null, pay: (usd) => translate().addCost('llm', usd) });
    const job = (async () => {
        if (mode === 'ask') {
            const row = await dbService.get().get('SELECT answer, sources FROM ask_log WHERE game_id = ? AND qhash = ? AND spoilers = ? AND seen = ? AND at > ? ORDER BY at DESC LIMIT 1',
                [id, qhash, spoilers ? 1 : 0, seenKey, Date.now() - DAY]).catch(() => null);
            if (row) {
                let a = {};
                let s = [];
                try { a = JSON.parse(row.answer || '{}'); s = JSON.parse(row.sources || '[]'); } catch { /* испорчено — как пусто */ }
                return { status: 200, json: { found: !!a.found, answer: a.answer || '', sources: s, more: a.more || null, ...(a.stuck ? { stuck: a.stuck } : {}), usd: 0, cached: true } };
            }
        }
        let usd = 0;
        const words = contentWords(q, lang);
        const names = q ? await namesIn(id, q, lang) : [];
        let terms = [...words, ...names.map((n) => n.src)];
        let kind = stuck ? 'stuck' : kindOf(q);
        let reason = '';
        let unknown = false;
        const spend = async (r) => {
            if (Number.isFinite(r?.cost)) usd += r.cost;
            else if (r && r.cost === null) unknown = true;
            await book.add(r);
        };
        const llmFailed = async (e) => {
            await spend(e);
            if (e.status === 402 || e.quota) { await translate().markExhausted('llm').catch(() => {}); return 'quota'; }
            if (e.status === 401 || e.status === 403) return 'key';
            return 'busy';
        };
        // Вопрос — словами игры: игра на другом языке, чем человек
        if (mode === 'ask' && q && (ctx.textLang !== lang || spoilers)) {
            try {
                const r = await llm.askJSON({ system: termsPrompt(), user: { question: q, game_language: llm.LANG_NAME[ctx.textLang] || ctx.textLang || 'Japanese', names }, maxTokens: 200 }, c, llmOpts());
                await spend(r);
                const more = asArray(r.json?.terms).filter((t) => typeof t === 'string' && t.trim() && t.length <= 40).slice(0, 16);
                terms = [...new Set([...terms, ...more])];
                if (KINDS.includes(r.json?.kind) && !stuck) kind = r.json.kind;
            } catch (e) {
                reason = await llmFailed(e);
                if (reason !== 'busy') mode = 'search';
            }
        }
        const st = kind === 'stuck' && mapId ? await stuckOf(id, person, ctx, mapId, selfLive, spoilers) : null;
        if (kind === 'stuck' && !st && !q) return { status: 200, json: { found: false, answer: '', sources: [], more: null, reason: 'no-place', usd } };
        // Поиск: куски индекса и реплики сцен; события сцены, что нашлась в репликах, второй раз не берём. «Что делать дальше?» ищет,
        // кто говорил о местах, где он ещё не был, и о тех, с кем не договорил, — их именами целиком (без нейросети — только список)
        const match = next ? (st && mode === 'ask' ? askIndex.phraseMatch(st.terms) : '') : askIndex.orMatch(terms);
        const rows = match ? await askIndex.search(id, match) : [];
        // Без спойлеров невиденное отсеется ниже: сцен — втрое больше, иначе лучшие совпадения (невиденные сцены) вытеснят виденные
        const groups = next ? NEXT_SCENES : SCENE_GROUPS;
        const sceneGroups = (match ? await sceneLines.gameLines(id, match, { limit: spoilers ? groups : groups * 3, around: 3, lang }) : []) || [];
        let cands = [];
        const sceneP = sceneGroups.map((g) => pieceOfScene(g, ctx)).filter((p) => !p.dialogue || p.ev);
        const sceneEvs = new Set(sceneP.map((p) => p.ev).filter(Boolean));
        for (const r of rows) {
            const p = pieceOfChunk(r, ctx);
            if (p.kind === 'event' && sceneEvs.has(`m${p.map}e${p.ev}`)) continue;
            if (p.kind === 'ce' && sceneEvs.has(`ce${p.ce}`)) continue;
            if (p.kind === 'item') { p.shown = p.text; p.text += giversLine(p, ctx, spoilers); }
            cands.push(p);
        }
        cands.push(...sceneP);
        if (q && kind === 'who') cands.push(...await peoplePieces(id, person, lang, spoilers));
        if (q && ENDINGS.test(q)) {
            const piece = endingsPiece(ctx, await allEndings(id), spoilers);
            if (piece) cands.push(piece);
        }
        cands.sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
        // Повторы текста (одна реплика на двух страницах события) — один раз; увиденный — главнее
        const texts = new Map();
        for (const p of cands) {
            const k = `${p.kind}\n${flat(p.text)}`;
            const was = texts.get(k);
            if (!was || (p.seen && !was.seen)) texts.set(k, p);
        }
        cands = cands.filter((p) => texts.get(`${p.kind}\n${flat(p.text)}`) === p);
        // Что отсеяно «Без спойлеров»: в игре дальше — среди лучших совпадений, а не всех слабых по одному слову
        const more = { game: 0 };
        if (!spoilers) {
            for (const p of cands.slice(0, CHUNKS + SCENES)) if (!p.seen) more.game++;
            cands = cands.filter((p) => p.seen);
        }
        // «Что делать дальше?»: сначала где он и куда отсюда, потом кто рядом, реплики и невиденное впереди, реплики этой карты, и
        // немного найденного по именам — следующему шагу хватает; без нейросети (поиск) — только список «Застрял»
        let order;
        if (next && st) {
            // Реплики этой карты — только страниц, что сейчас в силе (что говорят теперь), и без повторов: со спойлерами все страницы
            // всех событий съели бы место невиденного впереди
            const said = new Set();
            const sp = stuckPieces(st, ctx, spoilers).filter((p) => p.kind !== 'unlock' && (p.kind !== 'event' || (st.actives.get(p.ev) === p.page && !said.has(p.text) && said.add(p.text))));
            const np = mode === 'ask' ? await nextPieces(id, person, ctx, st, spoilers) : [];
            order = [...sp.filter((p) => p.kind !== 'event'), ...np, ...sp.filter((p) => p.kind === 'event'),
                ...cands.filter((p) => p.kind !== 'scene').slice(0, NEXT_RELATED), ...cands.filter((p) => p.kind === 'scene').slice(0, NEXT_SCENES)];
        } else order = [...(st ? stuckPieces(st, ctx, spoilers) : []), ...cands];
        const budget = next ? NEXT_CHARS : PIECES_CHARS;
        let pieces = [];
        let chars = 0;
        let nChunks = 0;
        let nScenes = 0;
        for (const p of order) {
            if (p.kind === 'scene' ? nScenes >= SCENES : !['exits', 'todo', 'path', 'map', 'unlock', 'endings', 'near', 'party', 'lines', 'recap', 'ahead'].includes(p.kind) && nChunks >= CHUNKS) continue;
            const line = `${headOf(p)}: ${p.text}`;
            if (chars + line.length > budget) continue;
            if (pieces.some((x) => x.ref === p.ref && x.kind === p.kind)) continue;
            chars += line.length + 8;
            if (p.kind === 'scene') nScenes++; else nChunks++;
            pieces.push({ ...p, line });
        }
        const moreOut = !next && !spoilers && more.game ? more : null;
        // Переписать вопрос не вышло (ключ, деньги), а запрос что-то стоил — расход в журнал, не в кеш
        if (mode === 'search' && billed(person, usd, unknown) > 0) await remember(user, id, qhash, spoilers, `fail:${seenKey}`, { found: false, answer: '' }, billed(person, usd, unknown));
        if (mode === 'search') {
            const shown = pieces.filter((p) => !['path', 'map'].includes(p.kind) || !st).slice(0, SEARCH_SHOWN);
            return { status: 200, json: { search: shown.map((p, i) => sourceOf(p, i + 1)), more: moreOut, ...(st ? { stuck: stuckList(st, spoilers) } : {}), ...(reason ? { reason } : c ? {} : { reason: 'no-engine' }), usd } };
        }
        if (!pieces.length) {
            const out = { found: false, answer: '', sources: [], more: moreOut, usd };
            if (billed(person, usd, unknown) > 0) await remember(user, id, qhash, spoilers, seenKey, out, billed(person, usd, unknown));
            return { status: 200, json: out };
        }
        const numbered = pieces.map((p, i) => `[${i + 1}] ${p.line}`);
        const shownAs = next ? await nextNames(id, lang, st, ctx.seen.now) : [];
        const user0 = next
            ? { game: ctx.title, ...(st?.place ? { place: st.place } : {}), spoilers, pieces: numbered, ...(shownAs.length ? { names: shownAs } : {}), answer_language: llm.LANG_NAME[lang] }
            : {
                game: ctx.title, question: q || (lang === 'ru' ? 'Я застрял. Куда дальше?' : lang === 'de' ? 'Ich komme nicht weiter. Wohin jetzt?' : 'I am stuck. Where to go next?'),
                kind, ...(st?.place ? { place: st.place } : {}), pieces: numbered, answer_language: llm.LANG_NAME[lang],
            };
        let r;
        try {
            r = await llm.askJSON({ system: next ? nextPrompt(lang) : answerPrompt(lang), user: user0, maxTokens: next ? NEXT_TOKENS : MAX_TOKENS }, c, llmOpts());
            await spend(r);
        } catch (e) {
            reason = await llmFailed(e);
            if (billed(person, usd, unknown) > 0) await remember(user, id, qhash, spoilers, `fail:${seenKey}`, { found: false, answer: '' }, billed(person, usd, unknown));
            return { status: 200, json: { search: pieces.slice(0, SEARCH_SHOWN).map((p, i) => sourceOf(p, i + 1)), more: moreOut, reason, usd } };
        }
        let a = answerOf(r.json, pieces.length, lang);
        // Без спойлеров — ни названия невиденного: такое предложение долой; ничего не осталось — сбой, а не «нет»
        if (a && next && !spoilers) {
            const keep = [...ctx.seen.maps, ...st.exits.map((x) => x.id)].flatMap((m) => [ctx.mapNames.get(m), ctx.ix?.mapNames.get(m)])
                .concat(asArray(ctx.seen.now?.party).map((x) => x.name), st.near.map((x) => x.name), st.todo.map((x) => x.event));
            const text = veiled(a.text, veilOf(ctx, keep.filter(Boolean)));
            a = text.length >= 3 ? { ...a, text } : null;
        }
        const out = a
            ? { found: true, answer: a.text, sources: a.cites.map((n) => sourceOf(pieces[n - 1], n)), more: null }
            : { found: false, answer: '', sources: [], more: moreOut };
        if (st && !a) out.stuck = stuckList(st, spoilers);
        // В кеш — только ответ и честное «нет» (found: false от модели). Не JSON, ответ без ссылок на куски, отказ — сбой: повтор
        // вопроса снова спросит нейросеть, а расход — в журнал отдельной строкой (в счёт дня и вопросов человека)
        const honest = !!a || (r.json && r.json.found === false);
        await remember(user, id, qhash, spoilers, honest ? seenKey : `fail:${seenKey}`, out, billed(person, usd, unknown));
        return { status: 200, json: { ...out, usd } };
    })().finally(() => { pending.delete(key); return book.close(); });
    pending.set(key, job);
    return job;
}

// Все концовки игры из индекса (для «сколько концовок»): заголовок и место
async function allEndings(id) {
    const db = await askIndex.open();
    if (!db) return [];
    return db.all("SELECT title, map, ev, ce FROM chunk WHERE game = ? AND kind = 'ending'", [id]).catch(() => []);
}

// Счёт дня и запросы в полёте — общие с поиском «Своими словами» (librarySearch.js): у людей один потолок на всё, что платит владелец
module.exports = { handle, price, nextUsd, priceNow, today, termsPrompt, answerPrompt, nextPrompt, answerOf, contentWords, kindOf, seenOf, sourceOf, spentToday, countToday, hold, release, billed, deps, RATE, PER_PERSON, PIECES_CHARS, NEXT_CHARS, MAX_TOKENS };
