// Вежливые запросы к сайтам, на которые ходит Mimikin сам (itch.io; список — SITES ниже). Сайты банят не за один запрос, а за поток с одного адреса, поэтому все исходящие
// запросы к ним идут через paceFetch, а не прямо через fetch:
//  — один порядок на сайт: между запросами не меньше паузы (человеку 1 с, фону — своя у каждого сайта);
//  — отказ (403/429/503, проверка Cloudflare) ставит сайт на паузу для всех: по Retry-After, иначе час, дальше вдвое,
//    не больше двух суток (first — своя первая пауза сайта). Пауза хранится в базе и переживает перезапуск;
//    пока она идёт, запрос даже не отправляется. Кроме одного: человек сам попросил данные игры (asked: сохранил ссылку,
//    «Это она», «Искать сейчас»), а с отказа прошло KNOCK_MS — один его гостевой запрос (без куки аккаунта) идёт сквозь
//    паузу, не чаще раза в KNOCK_MS. Сайт ответил (2xx) — пауза снята для всех; отказал — осталась как была. Отказы обычно
//    кончаются раньше паузы, и человек иначе ждал бы часы. Просмотры и прочие запросы человека сквозь паузу не идут;
//  — фону — дневной предел на сайт (до полуночи); человеку предел не мешает;
//  — фон смотрит robots.txt сайта (раз в сутки) и не заходит туда, куда он не пускает, и раньше паузы — на паузе
//    запретный адрес не идёт тоже. Не смогли прочесть
//    (проверка Cloudflare, сбой) — берём последние удачно прочитанные правила сайта (они в базе и переживают перезапуск), а если
//    не читали ни разу — встроенные (BUILTIN_ROBOTS). «Запретов нет» и «запрещено всё» из-за одного сбоя чтения — обе неверны;
//  — один честный User-Agent «Mimikin/<версия>» без адреса: поддельный «браузерный» сайт всё равно узнаёт по
//    отпечатку, а честному нечего скрывать. Сайт откажет — это его право, пауза скажет об этом человеку.
// Фон — это запросы внутри background(): по расписанию и из очереди поиска данных. Всё остальное — действие человека.
const { AsyncLocalStorage } = require('async_hooks');
const { version } = require('../../package.json');

const UA = `Mimikin/${version}`;
const HOUR = 3600 * 1000;
const MAX_PAUSE = 48 * HOUR;
const FRONT_GAP = 1000;
const KNOCK_MS = 15 * 60 * 1000;
const KEY = 'site_pace';
const KEEP_DAYS = 7;
const CRAWL_CAP = 300;                  // страниц в день на сайт у обхода списков (crawl): свой счётчик, чтобы он не съедал cap фона

// gap — пауза фона; cap — запросов фона в день; first — первая пауза после отказа (по умолчанию час);
// ua: false — свой User-Agent вызывающего; robots: false — не читать robots.txt (адрес зеркала, а не самого сайта)
const SITES = {
    itch: { hosts: ['itch.io'], gap: 3000, cap: 300 },
};
// Адреса, которые идут в свой сайт из SITES, а не в сайт хоста: { host: /…/, path: '/…', site } — проверка раньше смотрит путь
const PATH_SITES = [];
// Правила robots.txt по адресу сайта на случай, когда настоящие ни разу не удалось прочесть (сайт за проверкой Cloudflare)
const BUILTIN_ROBOTS = {};
const BY_HOST = new Map(Object.entries(SITES).flatMap(([site, c]) => c.hosts.map((h) => [h, site])));

// Запрет прийти (пауза, предел, robots.txt): вызывающие давно ловят e.limited («сайт просит подождать») и останавливают
// проход, поэтому он есть у всех трёх видов; why говорит, какой именно
class SiteLimited extends Error {
    constructor(site, why, until) {
        super(`${site}: ${why}`);
        this.limited = true;
        this.site = site;
        this.why = why;
        this.until = until || 0;
    }
}

const mode = new AsyncLocalStorage();
let db = null;
let loading = null;
let state = { pauses: {}, days: {}, robots: {}, health: {} };
let saveTimer = null;
const last = {};
const turns = {};
const robots = new Map();               // origin → { at, ttl, rules }: правила в памяти; последние удачно прочитанные — ещё и в state.robots (база)
const blocked = {};                     // сайт → { path, at }: путь, который не пустил robots.txt (для «Служб»; сутки)
const told = new Map();                 // сайт + путь → когда в журнал сервера писали об отказе robots.txt (раз в сутки на адрес)
const CRAWL = 'crawl';                  // mode: обход списков каталога — фон со своим дневным пределом
const ASKED = 'asked';                  // mode: человек сам попросил данные игры — может постучаться сквозь паузу
const gaps = { front: FRONT_GAP, scale: 1 };   // тесты обнуляют: scale = 0

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const siteOf = (host, path = '') => {
    const h = String(host || '').toLowerCase();
    return PATH_SITES.find((p) => p.host.test(h) && String(path).startsWith(p.path))?.site || BY_HOST.get(h) || '';
};
const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// База та же, что у остальных служб. Новая база — состояние читается заново
function attach(dbService) {
    db = dbService;
    loading = null;
}

function load() {
    loading ??= (async () => {
        try {
            const row = await db?.get().get('SELECT value FROM settings WHERE key = ?', [KEY]);
            const parsed = JSON.parse(row?.value || 'null');
            state = { pauses: parsed?.pauses || {}, days: parsed?.days || {}, robots: parsed?.robots || {}, health: parsed?.health || {} };
        } catch { state = { pauses: {}, days: {}, robots: {}, health: {} }; }
    })();
    return loading;
}

// Записываем не на каждый запрос, а раз в пару секунд: счётчики дня — не то, ради чего стоит нагружать базу
function save() {
    if (saveTimer || !db) return;
    saveTimer = setTimeout(() => {
        saveTimer = null;
        const days = Object.keys(state.days).sort().slice(-KEEP_DAYS);
        state.days = Object.fromEntries(days.map((d) => [d, state.days[d]]));
        db?.get().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [KEY, JSON.stringify(state)]).catch(() => {});
    }, 2000);
    saveTimer.unref?.();
}

const dayOf = (site) => {
    const d = ((state.days[today()] ??= {})[site] ??= { bg: 0, fg: 0, cr: 0 });
    d.cr ??= 0;                         // записи, сделанные до обхода, счётчика cr не знают
    return d;
};
const pausedUntil = (site) => (state.pauses[site]?.until > Date.now() ? state.pauses[site].until : 0);

// Не пускает ли сайт сейчас: пауза после отказа или выбранный дневной предел (только фону)
function check(site, back, crawl = false) {
    const until = pausedUntil(site);
    if (until) throw new SiteLimited(site, 'paused', until);
    if (crawl) { if (dayOf(site).cr >= CRAWL_CAP) throw new SiteLimited(site, 'cap'); }
    else if (back && dayOf(site).bg >= SITES[site].cap) throw new SiteLimited(site, 'cap');
}

// Сайт отказал: пауза по Retry-After, иначе час (или first сайта) и вдвое с каждым отказом подряд
function refuse(site, { status = 0, retryAfter = 0, why = 'refused' } = {}) {
    if (pausedUntil(site)) return;
    const prev = state.pauses[site]?.step || 0;
    const own = Math.min((SITES[site].first || HOUR) * 2 ** prev, MAX_PAUSE);
    const wait = retryAfter > 0 ? Math.min(retryAfter, MAX_PAUSE) : own;
    state.pauses[site] = { until: Date.now() + wait, step: prev + 1, status, why, at: Date.now() };
    console.warn(`[${site}] Сайт отказал (${status || why}): не спрашиваем до ${new Date(state.pauses[site].until).toLocaleString()}`); // с датой: пауза бывает и до послезавтра
    save();
}

// Как сайт отвечал: когда последний раз нормально (ok), когда начались сбои подряд (since) и последняя ошибка (err, at) — для вкладки
// «Задачи»: фоновые обходы падают молча, и «не работает itch.io» иначе приходится разбирать по журналу. Только короткий код
// (403, 503, timeout, network), без адресов и текста ответа. Страница «на обслуживании» с кодом 200 здесь — ответ; её отмечает разборщик сайта
function noteHealth(site, err = '') {
    const h = (state.health[site] ??= {});
    const now = Date.now();
    if (err) { h.since ??= now; h.err = err; h.at = now; } else { h.ok = now; delete h.since; }
    save();
}

// Ответ после паузы без отказа — отсчёт удвоений начинается заново
function accepted(site) {
    if (state.pauses[site]?.step && !pausedUntil(site)) { delete state.pauses[site]; save(); }
}

// Когда сайт отказал. Запись паузы до этой правки времени не помнит — считаем начало по её длине, а не «давно»
const refusedAt = (site, p) => p.at || p.until - Math.min((SITES[site].first || HOUR) * 2 ** Math.max((p.step || 1) - 1, 0), MAX_PAUSE);

// Можно ли сейчас постучаться сквозь паузу: человек сам попросил (asked), с отказа и с прошлого стука прошло KNOCK_MS
function knockable(site) {
    const p = state.pauses[site];
    const now = Date.now();
    return mode.getStore() === ASKED && !!pausedUntil(site) && now - refusedAt(site, p) >= KNOCK_MS && now - (p.knock || 0) >= KNOCK_MS;
}

// Стук занят: параллельный запрос его уже не получит, перезапуск сервера тоже — время лежит в базе вместе с паузой
function knock(site) {
    if (!knockable(site)) return false;
    state.pauses[site].knock = Date.now();
    save();
    return true;
}

// Стук прошёл: сайт снова отвечает — пауза снята для всех. Счёт удвоений остаётся: откажет снова раньше первого обычного
// удачного ответа — пауза будет вдвое длиннее, а не снова короткая (сайт, что отдаёт одну страницу и режет остальные)
function lift(site) {
    const p = state.pauses[site];
    if (!p) return;
    state.pauses[site] = { ...p, until: 0 };
    console.log(`[${site}] Сайт снова отвечает: пауза снята`);
    save();
}

const hasCookie = (h) => !!h && Object.keys(h instanceof Headers ? Object.fromEntries(h) : h).some((k) => k.toLowerCase() === 'cookie');

function retryAfterOf(res) {
    const raw = String(res.headers?.get?.('retry-after') || '').trim();
    if (!raw) return 0;
    if (/^\d+$/.test(raw)) return Number(raw) * 1000;
    const at = Date.parse(raw);
    return at > Date.now() ? at - Date.now() : 0;
}

// Очередь на сайт: по одному, с паузой от прошлого запроса
function turn(site, ms) {
    const slot = (turns[site] || Promise.resolve()).then(async () => {
        const wait = (last[site] || 0) + ms - Date.now();
        if (wait > 0) await sleep(wait);
        last[site] = Date.now();
    });
    turns[site] = slot.catch(() => {});
    return slot;
}

// robots.txt: группа с именем Mimikin, иначе «*»; правило — самое длинное совпавшее, при равенстве Allow
function parseRobots(text) {
    const groups = [];
    let cur = null;
    let fresh = false;
    for (const raw of String(text || '').split(/\r?\n/)) {
        const line = raw.replace(/#.*$/, '').trim();
        const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
        if (!m) continue;
        const field = m[1].toLowerCase();
        if (field === 'user-agent') {
            if (!cur || !fresh) { cur = { agents: [], rules: [] }; groups.push(cur); }
            cur.agents.push(m[2].toLowerCase());
            fresh = true;
        } else if (cur && (field === 'allow' || field === 'disallow')) {
            fresh = false;
            if (m[2]) cur.rules.push({ allow: field === 'allow', path: m[2] });
        } else fresh = false;
    }
    const own = groups.filter((g) => g.agents.some((a) => a.includes('mimikin')));
    return (own.length ? own : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
}

function robotsAllows(rules, path) {
    let best = null;
    for (const rule of rules) {
        const re = new RegExp('^' + rule.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
        if (!re.test(path)) continue;
        if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
    }
    return !best || best.allow;
}

// Ключ правил — адрес сайта без «www.»: у сайта обычно один robots.txt на оба имени
const robotsKey = (origin) => String(origin).replace('//www.', '//');
// Похоже ли прочитанное на robots.txt, а не на страницу проверки Cloudflare с кодом 200
// Браузерный ответ (DOM) у текстового файла — это <html>…<pre>текст</pre>…, поэтому текст берём из <pre> и раскодируем сущности
const robotsText = (text) => {
    let t = String(text || '');
    const pre = t.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i);
    if (pre && /user-agent\s*:/i.test(pre[1])) t = pre[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0*39;/g, "'").replace(/&amp;/g, '&');
    return t.trimStart().startsWith('<') ? null : t;
};

// Правила сайта. Читаем раз в сутки (после перезапуска — из базы, если им нет суток). Не прочли — НЕ «запретов нет» и НЕ «запрещено всё»:
// последние удачно прочитанные правила, а ни разу не читали — встроенные (BUILTIN_ROBOTS; для сайта без них — пусто). Следующая попытка
// через 6 часов. Пока сайт на паузе, напрямую не спрашиваем вовсе
async function robotsFor(origin, site) {
    const key = robotsKey(origin);
    const now = Date.now();
    const hit = robots.get(key);
    if (hit && now - hit.at < hit.ttl) return hit.rules;
    const saved = state.robots[key];
    if (!hit && saved && now - saved.at < 24 * HOUR) {
        const rules = parseRobots(saved.text);
        robots.set(key, { at: saved.at, ttl: 24 * HOUR, rules });
        return rules;
    }
    let text = null;
    if (!pausedUntil(site)) {
        try {
            await turn(site, SITES[site].gap * gaps.scale);
            const res = await globalThis.fetch(`${origin}/robots.txt`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
            if (res.ok) text = robotsText(await res.text());
            else if (res.status === 404) text = '';
        } catch { /* сеть — ниже: прежние правила */ }
    }
    if (text !== null) {
        state.robots[key] = { at: now, text: text.slice(0, 100000) };
        save();
        const rules = parseRobots(text);
        robots.set(key, { at: now, ttl: 24 * HOUR, rules });
        return rules;
    }
    const rules = parseRobots(saved?.text || BUILTIN_ROBOTS[key] || '');
    // Сайт на паузе, прямое чтение пропущено, а правил нигде нет: пустое «всё можно» в память на 6 часов не пишем — после паузы
    // файл надо прочитать, а не доверять пустоте
    if (!saved && !BUILTIN_ROBOTS[key] && pausedUntil(site)) return rules;
    // Правил нигде нет (сайт без встроенных, ни разу не читали) — пустое «всё можно» держим час, а не шесть: повтор скорее
    robots.set(key, { at: now, ttl: saved || BUILTIN_ROBOTS[key] ? 6 * HOUR : HOUR, rules });
    return rules;
}

// Пускает ли robots.txt фон по этому адресу. Человеку (не фон) — всегда да: он как браузер. Запрещённое — запись для «Служб» и одна строка
// в журнал сервера на адрес в сутки: раньше отказ глотался молча
async function robotsOk(url) {
    let u;
    try { u = new URL(String(url)); } catch { return true; }
    const site = siteOf(u.hostname, u.pathname);
    if (!site || SITES[site].robots === false || !inBackground()) return true;
    await load();
    const rules = await robotsFor(u.origin, site);
    if (robotsAllows(rules, u.pathname + u.search)) return true;
    const now = Date.now();
    blocked[site] = { path: u.pathname, at: now };
    const mark = `${site} ${u.pathname}`;
    if (now - (told.get(mark) || 0) >= 24 * HOUR) {
        told.set(mark, now);
        console.warn(`[${site}] robots.txt сайта не пускает на ${u.pathname}: фон туда не ходит`);
    }
    return false;
}

// Подменяет fetch для сайтов из SITES; для остальных адресов — обычный fetch. send — чем отправить (по умолчанию fetch;
// httpsGet из scraper.js идёт модулем https). gap: false — вызывающий сам держит паузу (своя очередь с приоритетом
// человека): здесь только отказы, счётчики, предел и robots.txt. account — запрос с кукой аккаунта: простой 403 —
// отказ аккаунту (бан), а не сайту; сайт на паузу не ставим, гостю он по-прежнему открыт (вход выключит вызывающий).
// members — страница, которую сайт может закрыть гостям (только вошедшим): простой 403 — «нужен вход»,
// а не отказ сайта; остальные его страницы гостю открыты, и паузы нет — что делать с такой страницей, решает вызывающий
async function paceFetch(url, options = {}, { gap = true, send = (...a) => globalThis.fetch(...a), account = false, members = false } = {}) {
    let u;
    try { u = new URL(String(url)); } catch { return send(url, options); }
    const site = siteOf(u.hostname, u.pathname);
    if (!site) return send(url, options);
    await load();
    const crawl = mode.getStore() === CRAWL;
    const back = mode.getStore() === true || crawl;
    // Стучится только гость: запрос с кукой аккаунта сквозь паузу не идёт никогда
    // robots.txt раньше паузы: запретный адрес не должен идти ни прямо, ни после паузы запасным путём (вызывающий ловит 'paused' и
    // идёт запасным путём, а тот к запрету равнодушен)
    if (back && !(await robotsOk(url))) throw new SiteLimited(site, 'robots');
    const knocking = !account && !hasCookie(options.headers) && knock(site);
    if (!knocking) check(site, back, crawl);
    if (gap) await turn(site, (back ? SITES[site].gap : gaps.front) * gaps.scale);
    // Пока ждали очередь, другой запрос мог получить отказ или выбрать предел
    if (!knocking) check(site, back, crawl);
    dayOf(site)[crawl ? 'cr' : back ? 'bg' : 'fg']++;
    save();
    const headers = { ...(options.headers instanceof Headers ? Object.fromEntries(options.headers) : options.headers) };
    if (SITES[site].ua !== false) headers['User-Agent'] = UA;
    let res;
    try {
        res = await send(url, { ...options, headers });
    } catch (e) {
        noteHealth(site, e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'timeout' : 'network');
        throw e;
    }
    // 404 — сайт ответил, но страницы нет: ни «хорошо», ни сбой
    if (res.ok) noteHealth(site);
    else if (res.status >= 500 || [403, 429].includes(res.status)) noteHealth(site, String(res.status));
    const challenge = res.headers?.get?.('cf-mitigated') === 'challenge';
    if ((account || members) && res.status === 403 && !challenge) return res;
    // Отказ на стук паузу не продлевает: refuse() на идущей паузе ничего не меняет. Снимает её только настоящий ответ —
    // 404, 500 и 52x от Cloudflare сайт ответившим не делают
    if ([403, 429, 503].includes(res.status) || challenge) {
        refuse(site, { status: res.status, retryAfter: retryAfterOf(res) });
    } else if (knocking) {
        if (res.ok) lift(site);
    } else accepted(site);
    return res;
}

// Работа по расписанию или из очереди поиска: её запросы считаются фоновыми
const background = (work) => mode.run(true, work);
// И наоборот: внутри фоновой очереди работа, которую попросил человек («Искать сейчас»), — не фон
const foreground = (work) => mode.run(false, work);
// Обход списков каталога: тот же фон (пауза, robots.txt, интервал), но запросы идут в свой дневной счёт CRAWL_CAP, а не в cap фона
const crawl = (work) => mode.run(CRAWL, work);
// Потрачен ли сегодня счёт обхода у сайта (по имени из SITES)
const crawlSpent = (site) => !!SITES[site] && dayOf(site).cr >= CRAWL_CAP;
// Идёт ли сейчас фон: у запасных путей для фона свой, меньший дневной предел
const inBackground = () => mode.getStore() === true || mode.getStore() === CRAWL;
// Человек сам попросил данные игры (сохранил ссылку, «Это она», «Искать сейчас»): не фон, и можно постучаться сквозь паузу
const asked = (work) => mode.run(ASKED, work);

// Для «Служб»: по каждому сайту — запросов сегодня и за неделю, пауза (до когда и почему), что запретил robots.txt
async function status(now = Date.now()) {
    await load();
    return Object.entries(SITES).map(([site, c]) => {
        const week = Object.values(state.days).reduce((n, d) => n + (d[site] ? d[site].bg + d[site].fg + (d[site].cr || 0) : 0), 0);
        const t = dayOf(site);
        const p = state.pauses[site];
        return {
            // today — только то, что считается против cap (фон и человек); обход списков идёт в свой счёт crawl / crawlCap, иначе «Службы»
            // показали бы запросов сегодня больше, чем предел фона
            site, today: t.bg + t.fg, back: t.bg, cap: c.cap, crawl: t.cr, crawlCap: CRAWL_CAP, week,
            ...(p && p.until > now ? { pausedUntil: p.until, status: p.status } : {}),
            ...(state.health[site] ? { lastOk: state.health[site].ok || 0, failingSince: state.health[site].since || 0, lastError: state.health[site].err ? { at: state.health[site].at, what: state.health[site].err } : null } : {}),
            ...(blocked[site] && now - blocked[site].at < 24 * HOUR ? { robots: blocked[site].path } : {}),
        };
    });
}

// Пока какой-то из сайтов (по имени хоста в журнале поиска: «itch.io») на паузе — до когда; иначе 0
function pausedUntilFor(hosts) {
    let until = 0;
    for (const h of hosts) {
        const site = siteOf(String(h).replace(/^(?:www\.)?/, '')) || siteOf(`www.${String(h)}`);
        if (site) until = Math.max(until, pausedUntil(site));
    }
    return until;
}

// До когда на паузе сайт из SITES по имени; 0 — не на паузе
const pausedUntilSite = async (site) => { await load(); return pausedUntil(site); };
// Каким кодом отказал сайт, поставивший паузу (0 — паузы нет). У страниц с members простой 403 паузы не ставит, поэтому 403 на паузе —
// проверка Cloudflare, а 429/503 — «реже»
const pauseStatus = async (site) => { await load(); return pausedUntil(site) ? state.pauses[site].status || 0 : 0; };

// Только для тестов: паузы и очередь в ноль, состояние чистое
function reset({ fast = true } = {}) {
    state = { pauses: {}, days: {}, robots: {}, health: {} };
    loading = Promise.resolve();
    gaps.scale = fast ? 0 : 1;
    gaps.front = fast ? 0 : FRONT_GAP;
    robots.clear();
    for (const k of Object.keys(blocked)) delete blocked[k];
    told.clear();
    for (const k of Object.keys(last)) delete last[k];
    clearTimeout(saveTimer);
    saveTimer = null;
}

module.exports = { fetch: paceFetch, background, foreground, crawl, crawlSpent, inBackground, asked, knockable, attach, check, refuse, status, pausedUntilFor, pausedUntilSite, pauseStatus, siteOf, robotsOk, parseRobots, robotsAllows, reset, SiteLimited, SITES, UA };
