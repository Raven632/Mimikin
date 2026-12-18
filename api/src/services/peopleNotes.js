const dbService = require('../db/database.js');
const llm = require('./llm.js');
const spend = require('./spend.js');
const sceneTitles = require('./sceneTitles.js');
const peopleWords = require('./peopleWords.js');
const { option } = require('../utils/options.js');

// «Кто есть кто»: короткие описания людей сами, «совсем дёшево». При первом открытии вкладки игры — один запрос к нейросети из «Настроек»
// на игру и язык: только названные люди со строками и без всякой записи, коротко, вход до INPUT_MAX знаков. Платит владелец, в пределах
// дня (people_daily_cents, по журналу расходов: вид people_auto). Выключено (people_llm) — только кнопка владельца, как раньше.
// Платной кнопки это не отменяет: она «Описать подробнее» и берёт короткие описания как недописанные. people.js зовёт maybe() из GET и
// отдаёт «идёт описание» — сам запрос идёт фоном: ни план (чтение карт), ни нейросеть ответ не держат
const people = () => require('./people.js');

const NAMES_MAX = 24;
const LOCAL_MAX = 12;
const ROLES_MAX = 30;
const INPUT_MAX = 16000;
const START_LINES = 3;
const START_CHARS = 360;
const LATER_LINES = 4;
const LATER_CHARS = 480;
const LINE_MAX = 200;
const PROFILE_MAX = 160;
// Токенов ответа на человека (по-русски, с запасом) и на роль; потолок ответа — цена не больше ≈ $0,006 даже в пик
const OUT_PER = 150;
const OUT_ROLE = 12;
const MAX_TOKENS = 5000;
const OUT_SHARE = 0.8;
// Своя модель (Gemma на ноутбуке) 3–4 тыс. токенов за обычные 120 с не выдаст
const SLOW_MS = 300 * 1000;
const REDO_MS = 7 * 86400e3;
const RETRY_MS = 60 * 60 * 1000;
const FLYING_USD = 0.01;
const PROMPT_CACHED = 650;

// Состояние в памяти: одно автоописание на сервер, прошлые сбои, «половина людей» после неразобранного ответа
const state = { busy: null, failedAt: new Map(), half: new Map() };
const dayStart = (now) => { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
const keyOf = (id, lang) => `${id}\n${lang}`;
const asArray = (v) => (Array.isArray(v) ? v : []);

function notesPrompt(lang) {
    const P = people();
    const name = llm.LANG_NAME[lang];
    return [
        `You write very short notes for the "Who's who" page of an RPG Maker game, for a player who reads ${name}.`,
        'Input: a JSON object {"people": [{"id", "name": as written in the game, "profile": the game\'s own profile text (may be absent), "start": numbered lines from the character\'s first appearances, "later": numbered lines from later in the game}], "roles": names of unnamed roles, "known_names": fixed spellings}. A line looks like "L12 [place] speaker: words"; the text is usually Japanese, Chinese or English. Line numbers are unique across the whole input.',
        'Output: only a JSON object {"people": [{"id", "name", "gender", "role", "start": [{"t", "l": [line numbers]}], "full": [{"t", "l": [line numbers]}], "profile"}], "roles": {"original name": "translation"}}.',
        'Rules:',
        ...P.common(name, lang),
        `- name: the character's name in ${name}.`,
        '- gender: "f" or "m" only if the lines make it clear, else "".',
        '- role: at most 30 characters, who they are as the player first meets them. Only from their "start" lines.',
        '- start: one sentence only from their own "start" lines; in "l" — the numbers of those lines.',
        '- full: one or two sentences from all their own lines; in "l" — their line numbers.',
        '- A sentence without its own line numbers — leave it out. Never use another character\'s line numbers.',
        `- profile: the game's profile text translated into ${name}; only if "profile" is given and not already in ${name}, else "".`,
        `- roles: translate each job or role into ${name} (a title, not a transliteration); leave out what you are not sure of.`,
    ].join('\n');
}

// Реплика до LINE_MAX знаков, номер строки — сквозной на весь запрос
const relabel = (line, n) => `L${n}${String(line).replace(/^L\d+/, '').slice(0, LINE_MAX)}`;

// Равномерно по сюжету: каждая k-я, а не первые подряд
function spread(list, count) {
    if (list.length <= count) return list.map((x, i) => [x, i]);
    return Array.from({ length: count }, (_, j) => { const i = Math.floor(((j + 0.5) * list.length) / count); return [list[i], i]; });
}
function takeChars(items, max) {
    const out = [];
    let size = 0;
    for (const it of items) { size += it[0].length; if (out.length && size > max) break; out.push(it); }
    return out;
}

// Кого и что спрашиваем. → { items: [{ id: 'p1', pid, h, user, refs, lo, hi, startHi }], roles, known, chars, completion } или null
// «Только названные со строками и без всякой записи»: ни data.people[pid], ни записи под прежним ключом склеенного (was), ни правки
// владельца start/full. Не по h, как кнопка: оплаченное в октябре полное описание после обновления игры не должно стать коротким
async function selectionOf(id, lang, { half = false } = {}) {
    const P = people();
    const plan = await P.planOf(id, lang);
    if (!plan) return null;
    const w = await P.walkOf(id);
    const row = await P.rowOf(id, lang);
    const data = row?.data || {};
    const edits = row?.edits || {};
    const byPid = new Map(w.people.map((p) => [p.id, p]));
    const index = await require('./gallery.js').cached(id).catch(() => null);
    const cast = index && index.scripts ? await require('./gallery.js').cast(id, index).catch(() => null) : null;
    const scenes = P.scenesOf(w, index, cast);
    const c = P.llmOf();
    const cap = c && llm.isLocal(c.base) ? LOCAL_MAX : NAMES_MAX;
    const limit = Math.max(1, Math.floor((half ? cap / 2 : cap)));
    const free = plan.people.filter((x) => {
        const p = byPid.get(x.pid);
        if (!p || peopleWords.isRole(p.src) && !p.actors.length && !P.leadOf(p, scenes)) return false;
        const keys = P.membersOf(p);
        const has = keys.some((k) => data.people?.[k] || typeof edits[k]?.start === 'string' || typeof edits[k]?.full === 'string');
        return !has && (x.user.start.length || x.user.later.length);
    });
    // Важность: главные и отряд, потом по весу (сцены × 20 + реплики)
    const rank = (x) => { const p = byPid.get(x.pid); return (P.leadOf(p, scenes) ? 1e9 : 0) + P.weightOf(p, scenes); };
    free.sort((a, b) => rank(b) - rank(a));
    const items = [];
    let n = 0;
    let chars = 0;
    const roles = [];
    for (const x of free) {
        if (items.length >= limit) break;
        const startLines = takeChars(x.user.start.map((l, i) => [l, i]).slice(0, START_LINES), START_CHARS);
        const laterPick = takeChars(spread(x.user.later, LATER_LINES).map(([l, i]) => [l, x.startN + i]), LATER_CHARS);
        if (!startLines.length && !laterPick.length) continue;
        const lo = n + 1;
        const lines = [];
        const refs = [];
        for (const [l, i] of startLines) { lines.push(relabel(l, ++n)); refs.push(x.refs[i]); }
        const startHi = n;
        for (const [l, i] of laterPick) { lines.push(relabel(l, ++n)); refs.push(x.refs[i]); }
        const user = { id: `p${items.length + 1}`, name: x.user.name, ...(x.user.profile ? { profile: String(x.user.profile).slice(0, PROFILE_MAX) } : {}),
            start: lines.slice(0, startHi - lo + 1), later: lines.slice(startHi - lo + 1) };
        const size = JSON.stringify(user).length;
        if (items.length && chars + size > INPUT_MAX) { n = lo - 1; break; }
        chars += size;
        items.push({ id: user.id, pid: x.pid, h: x.h, user, refs, lo, hi: n, startHi });
    }
    // Безымянные роли без перевода: нейросеть переведёт (имена людей игры без записи в словарях)
    const { names } = await P.namesFor(id, lang, [...new Set(w.people.filter((p) => peopleWords.isRole(p.src) && !p.actors.length).map((p) => p.src))], w);
    for (const p of w.people) if (peopleWords.isRole(p.src) && !p.actors.length && !names.has(p.src) && roles.length < ROLES_MAX) roles.push(p.src);
    if (!items.length) return { items: [], roles: [], w };
    return { items, roles, known: plan.known, w, chars, completion: OUT_PER * items.length + OUT_ROLE * roles.length };
}

// Цена до запроса: один запрос, подсказка из кеша. → { usd: [вне пика, в пик] | null, people, roles }
async function estimate(id, lang, sel = null) {
    const c = people().llmOf();
    const s = sel || await selectionOf(id, lang);
    if (!c || !s || !s.items.length) return { usd: null, people: 0, roles: 0 };
    const cjk = (t) => [...String(t)].filter((ch) => /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(ch)).length;
    const text = JSON.stringify(s.items.map((x) => x.user));
    const prompt = Math.round(cjk(text) * 0.8 + (text.length - cjk(text)) * 0.3 + 150);
    return { usd: llm.estimateAsk({ requests: 1, prompt, cached: PROMPT_CACHED, completion: s.completion }, c).usd, people: s.items.length, roles: s.roles.length };
}

// Сколько уже потрачено за сутки на «Кто есть кто» само: автоописания и перевод мест и условий (peopleTl.js) — один дневной предел
// people_daily_cents на оба дела (перевод берёт из него не больше половины). Цена из журнала (usd, иначе обещанная est, иначе 1 ¢),
// своя модель — 0 (бесплатна)
async function spentToday(now = Date.now()) {
    const r = await dbService.get().get("SELECT COALESCE(SUM(COALESCE(usd, est, ?)), 0) AS s FROM llm_log WHERE kind IN ('people_auto', 'people_tl') AND at >= ?", [FLYING_USD, dayStart(now)]).catch(() => null);
    return r?.s || 0;
}

// Дешёвые условия — всё в GET. true — дело запущено (ответ скажет state: 'running', auto: true)
async function maybe(id, lang, person, w, { now = Date.now() } = {}) {
    const P = people();
    if (!option('people_llm') || state.busy || P.jobs.has(id)) return false;
    // Место занимаем сразу, до первого await: иначе второе открытие вкладки в эти доли секунды прошло бы те же проверки и начало
    // второй, платный проход. Не вышло по условиям — освобождаем
    const key = keyOf(id, lang);
    const job = { lang, done: 0, total: 1, auto: true };
    P.jobs.set(id, job);
    state.busy = key;
    const release = () => { if (P.jobs.get(id) === job) P.jobs.delete(id); if (state.busy === key) state.busy = null; };
    let c = null;
    try { c = await allowed(id, lang, w, key, now); } catch (e) { release(); throw e; }
    if (!c) { release(); return false; }
    job.promise = run(id, lang, person, w, c, job).catch((e) => { state.failedAt.set(key, Date.now()); console.error(`[Кто есть кто] ${id}: автоописание не вышло: ${e.message}`); })
        .finally(release);
    return true;
}

// Можно ли описывать само: → настройки нейросети или null
async function allowed(id, lang, w, key, now) {
    const P = people();
    const c = P.llmOf();
    if (!c) return null;
    const tl = P.translate();
    if (await tl.exhausted('llm', now).catch(() => false) && !(await tl.llmBack(now, { ask: false }).catch(() => false))) return null;
    if (now - (state.failedAt.get(key) || 0) < RETRY_MS) return null;
    const row = await P.rowOf(id, lang);
    if (row?.auto_at && !(row.src !== w.src && now - row.auto_at > REDO_MS)) return null;
    if (!llm.isLocal(c.base) && (await spentToday(now)) * 100 >= option('people_daily_cents')) return null;
    return c;
}

async function markAuto(id, lang, src) {
    await dbService.get().run(`INSERT INTO game_people (game_id, lang, src, auto_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(game_id, lang) DO UPDATE SET auto_at = excluded.auto_at, src = excluded.src`, [id, lang, src, Date.now()]);
}

// Ответ → записи людей. Номера строк сквозные: у каждого свои, чужой номер — не его (предложение без своих номеров не берём)
function recordsOf(json, sel, lang) {
    const P = people();
    const out = [];
    const names = {};
    const byId = new Map(sel.items.map((x) => [x.id, x]));
    for (const a of asArray(json?.people)) {
        const x = byId.get(a?.id);
        if (!x) continue;
        const start = P.factsOf(a.start, 1, x.lo, x.startHi, lang);
        const full = P.factsOf(a.full, 2, x.lo, x.hi, lang);
        if (!start.length && !full.length) continue;
        const used = [...new Set([...start, ...full].flatMap((f) => f.l))].sort((p, q) => p - q);
        const at = new Map(used.map((n, i) => [n, i]));
        const conv = (list) => list.map((f) => ({ t: f.t, r: f.l.map((n) => at.get(n)) }));
        const role = P.cutWords(a.role, 30);
        const profile = typeof a.profile === 'string' ? P.cutWords(a.profile, 300) : '';
        const gender = a.gender === 'f' || a.gender === 'm' ? a.gender : '';
        const name = P.nameOk(a.name, lang) ? a.name.trim() : '';
        out.push({ pid: x.pid, src: x.user.name, name, rec: {
            h: x.h, short: 1, ...(name ? { name } : {}), gender, role: P.goodText(role, lang) ? role : '', start: conv(start), full: conv(full),
            refs: used.map((n) => x.refs[n - x.lo]), ...(profile && P.goodText(profile, lang) ? { profile } : {}),
        } });
        if (name && name !== x.user.name) names[x.user.name] = name;
    }
    const roles = {};
    for (const [src, t] of Object.entries(json?.roles && typeof json.roles === 'object' ? json.roles : {})) {
        if (sel.roles.includes(src) && typeof t === 'string' && P.nameOk(t, lang) && t.trim() !== src) roles[src] = t.trim();
    }
    return { out, names: { ...names, ...roles } };
}

async function run(id, lang, person, w, c, job) {
    const P = people();
    const key = keyOf(id, lang);
    const half = state.half.get(key) || false;
    const sel = await selectionOf(id, lang, { half });
    if (!sel || !sel.items.length) { await markAuto(id, lang, w.src); return; }
    const book = spend.tab({ kind: 'people_auto', game: id, person, model: c.model, est: (await estimate(id, lang, sel).catch(() => null))?.usd, pay: (usd) => P.translate().addCost('llm', usd) });
    let usd = 0;
    try {
        const user = { people: sel.items.map((x) => x.user), roles: sel.roles, ...(Object.keys(sel.known || {}).length ? { known_names: sel.known } : {}), answer_language: llm.LANG_NAME[lang] };
        const r = await llm.askJSON({ system: notesPrompt(lang), user, maxTokens: MAX_TOKENS }, c, { fetch: P.deps.fetch || undefined, timeout: P.deps.timeout || (llm.isLocal(c.base) ? SLOW_MS : undefined), backoff: P.deps.backoff || undefined });
        if (Number.isFinite(r.cost)) usd = r.cost;
        await book.add(r);
        const { out, names } = recordsOf(r.json, sel, lang);
        if (!r.json || !out.length) {
            // Ответ обрезан или не разобрался: деньги ушли, записей нет. Следующая попытка — с половиной людей
            state.half.set(key, true);
            state.failedAt.set(key, Date.now());
            console.log(`[Кто есть кто] ${id} (${lang}): автоописание без годного ответа${usd ? `, ≈$${usd.toFixed(4)}` : ''}`);
            return;
        }
        state.half.delete(key);
        let n = 0;
        // Одной записью: цена — один раз. Кнопка владельца могла успеть раньше: есть запись (и под прежним ключом склеенного) — не трогаем
        await P.saveData(id, lang, (data) => {
            for (const x of out) {
                const keys = P.membersOf(w.people.find((p) => p.id === x.pid) || { id: x.pid });
                if (keys.some((k) => data.people?.[k])) continue;
                data.people = { ...(data.people || {}), [x.pid]: x.rec };
                n++;
            }
        }, usd, w.src);
        if (Object.keys(names).length) await sceneTitles.saveNames(id, lang, names).catch(() => {});
        P.dropPlan(id);
        await markAuto(id, lang, w.src);
        job.done = 1;
        console.log(`[Кто есть кто] ${id} (${lang}): короткие описания ${n} из ${sel.items.length}${usd ? `, ≈$${usd.toFixed(4)}` : ''}`);
    } catch (e) {
        await book.add(e).catch(() => {});
        // Ключ не принят, деньги кончились — стоп: следующая попытка не раньше чем через час
        if (e.status === 402 || e.quota) await P.translate().markExhausted('llm').catch(() => {});
        state.failedAt.set(key, Date.now());
        throw e;
    } finally {
        await book.close();
    }
}

module.exports = { maybe, estimate, selectionOf, spentToday, notesPrompt, recordsOf, state, LIMITS: { NAMES_MAX, LOCAL_MAX, INPUT_MAX, MAX_TOKENS, SLOW_MS } };
