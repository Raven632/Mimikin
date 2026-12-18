const dbService = require('../db/database.js');

// Журнал фоновых задач сервера (таблица jobs_log): когда задача шла и чем кончилась — для «Настройки → Задачи».
// Новых таймеров здесь нет: каждая служба по-прежнему сама ставит свой setInterval, а wrap() оборачивает то, что он вызывает,
// и тот же вызов отдаёт «Запустить сейчас». Одна строка — один проход. Пустые проходы (ничего не нашли, ничего не убрали)
// в базу не пишем: у часовых задач их 24 в сутки и они вытеснили бы настоящие; для «когда шла» они остаются в памяти (lastRun).
// Строки живут 30 дней и не больше ROWS_MAX. Журнал только для показа: нет базы или сбой записи — задача на этом не останавливается
const KEEP_MS = 30 * 86400e3;
const ROWS_MAX = 5000;
const STATES = ['ok', 'partial', 'error', 'skipped', 'interrupted'];
const BYS = ['timer', 'manual', 'check', 'event'];
// Что из ответа службы попадает в итог: только числа из этого списка (имена — ключи подписей в locales, set_jobs.sum)
const SUM_KEYS = ['checked', 'updates', 'asked', 'found', 'covers', 'fresh', 'errors', 'resumed', 'removed', 'indexed', 'galleries', 'sent', 'steps', 'made'];
const PAGE = 30;

// Каталог: группа вкладки и как показать «Запустить сейчас».
//   mode: btn — сразу; confirm — только после окна с ценой (платные и долгие); check — через «Проверить всё»; none — кнопки нет
//   net — ходит на сайты (не при OFFLINE=1); sites — ещё и не при SITE_CHECKS=off; site — сайт из utils/sitePace.js (пауза и дневной предел);
//   key — нужен ключ службы; option — нужна опция (индекс по файлам)
const CATALOG = {
    // Очередь тратит ScraperAPI на страницах itch.io (10 кредитов за страницу): ручной запуск — только после окна с числами
    lookup: { group: 'sites', mode: 'confirm', net: true, sites: true },
    full: { group: 'lib', mode: 'check', net: true },
    lines: { group: 'lib', mode: 'btn' },
    tlr: { group: 'lib', mode: 'btn' },
    tgd: { group: 'link', mode: 'btn' },
    tgb: { group: 'link', mode: 'btn' },
    // Копии библиотеки (services/backups.js): раз в час — своя копия, если новейшей больше 20 часов; проверка — раз в неделю после копии
    bkp: { group: 'lib', mode: 'btn' },
    bkc: { group: 'lib', mode: 'btn' },
    // Уборки: стирают файлы, ручного запуска нет — срок у них свой
    trash: { group: 'service', mode: 'none' },
    tlc: { group: 'service', mode: 'none' },
    tmp: { group: 'service', mode: 'none' },
};

const sched = {};       // id → { every, first, t0 }: чем ставил таймер сам сервис; t0 — когда
const runners = {};     // id → (by) => Promise: тот же проход, что у таймера
const running = new Map();   // id → { at, by }
const lastRun = {};     // id → { at, ended, state, by }: в том числе пустые проходы, что в базу не попали
const lastOk = {};      // id → когда проход кончился удачно (ok/partial, и пустой тоже): первая задержка таймера считается от него
let infos = {};         // id → async () => числа для окна подтверждения
let polls = () => [];
let lastPrune = 0;

// Текст ошибки уходит в базу, копию и на экран, а в нём бывают адрес с api_key=, кука, токен: чистим той же очисткой, что журнал
// сервера (utils/serverLog.js: redactLine со всеми известными секретами). Не вышло почистить — не пишем ничего, а не как есть
function redacted(text) {
    const s = String(text ?? '');
    if (!s) return '';
    try {
        const report = require('./problemReport.js');
        return report.redactLine(s, { secrets: report.knownSecrets() });
    } catch { return '<hidden>'; }
}

const db = () => { try { return dbService.get(); } catch { return null; } };
const cut = (s, n) => String(s ?? '').slice(0, n);

// Число из ответа службы: массив — его длина (fresh: список новинок)
const numOf = (v) => (Array.isArray(v) ? v.length : Number.isFinite(v) ? v : null);

// Итог прохода. null — проход пустой, строку не пишем. partial — служба сказала, что сделала не всё
function summarize(result, opts = {}) {
    const flags = !!(result && typeof result === 'object' && (result.limited || result.stopped || result.failed || result.partial));
    let sum = null;
    if (opts.sum) sum = opts.sum(result) || null;
    else if (result && typeof result === 'object' && !Array.isArray(result)) {
        for (const k of SUM_KEYS) {
            const n = numOf(result[k]);
            if (n !== null) (sum ??= {})[k] = n;
        }
    }
    if (!sum && !flags) return null;
    // quiet: «всё по нулям» — тоже пусто
    if (opts.quiet && !flags && sum && !Object.values(sum).some((n) => n > 0)) return null;
    return { sum, partial: flags };
}

// Ядро: строка в начале прохода (чтобы перезапуск посреди дела остался в журнале как «оборвано»), итог в конце.
// Результат и ошибка идут вызывающему как есть
async function track(id, by, fn, opts = {}) {
    const started = Date.now();
    const database = db();
    let rowId = null;
    // Тот же проход уже идёт (служба отдаёт идущий): вторую строку не пишем
    if (running.has(id)) return fn();
    running.set(id, { at: started, by });
    try {
        const r = await database?.run('INSERT INTO jobs_log (job, at, ended, state, by) VALUES (?, ?, 0, ?, ?)', [id, started, 'running', by]);
        rowId = r?.lastID ?? null;
    } catch { /* см. шапку */ }
    const finish = async (state, summary, error, keep = true) => {
        running.delete(id);
        const ended = Date.now();
        lastRun[id] = { at: started, ended, state, by };
        // Удачный конец — в базу (settings), а не в jobs_log: пустые проходы туда не пишутся, а перезапуск сервера (каждая выкатка)
        // иначе запускал бы все задачи заново через минуту — долгая задача шла бы по десять раз за день
        if (state === 'ok' || state === 'partial') {
            lastOk[id] = ended;
            try { await database?.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [`job_ok:${id}`, String(ended)]); } catch { /* см. шапку */ }
        }
        try {
            if (rowId === null) return;
            if (!keep) await database.run('DELETE FROM jobs_log WHERE id = ?', [rowId]);
            else await database.run('UPDATE jobs_log SET ended = ?, state = ?, summary = ?, error = ? WHERE id = ?',
                [ended, state, summary ? JSON.stringify(summary) : '', cut(redacted(error), 200), rowId]);
            if (ended - lastPrune > 3600e3) { lastPrune = ended; await prune(ended, database); }
        } catch { /* см. шапку */ }
    };
    try {
        const result = await fn();
        // Служба сама сказала, что стоит (result.paused = { why, site, until }: пауза сайта, дневной запас): это «пропущено», а не пустой проход
        if (result?.paused?.until) {
            await finish('skipped', { why: cut(result.paused.why || 'paused', 20), site: cut(result.paused.site, 20), until: Number(result.paused.until) || 0 }, '');
            return result;
        }
        const s = summarize(result, opts);
        await finish(s?.partial ? 'partial' : 'ok', s?.sum, '', !!s);
        return result;
    } catch (e) {
        // Сайт просит подождать (пауза, предел дня, robots): не сбой, а «пропущено», и причина — в итоге
        if (e?.limited) await finish('skipped', { why: cut(e.why, 20), site: cut(e.site, 20), until: Number(e.until) || 0 }, '');
        else await finish('error', null, e?.message || e);
        throw e;
    }
}

// Подписать функцию службы: тот же вызов — таймеру (by 'timer') и «Запустить сейчас» (runNow).
// opts: every/first — как ставил таймер сам сервис, sum — свой разбор ответа, quiet — нули не пишем
function wrap(id, fn, opts = {}) {
    schedule(id, opts);
    runners[id] = (by) => track(id, by, fn, opts);
    return () => timerRun(id);
}

// Когда задача в последний раз кончилась удачно (0 — не помним): сначала память, потом база
async function okAt(id) {
    if (lastOk[id]) return lastOk[id];
    try { lastOk[id] = Number((await db()?.get('SELECT value FROM settings WHERE key = ?', [`job_ok:${id}`]))?.value) || 0; } catch { /* см. шапку */ }
    return lastOk[id] || 0;
}

// Запуск по таймеру службы. Службы ставят свой setTimeout(first) и setInterval(every), а сервер перезапускают при каждой выкатке — и
// «первый» проход шёл через минуту после каждого старта. Первый вызов ждёт до every после прошлого удачного прохода (задержка с
// момента старта — не меньше first: он уже прошёл), а промежуточные вызовы, пришедшие раньше половины срока, пропускаются.
// «Запустить сейчас» (runners напрямую) этого не касается
async function timerRun(id) {
    const s = sched[id];
    if (s?.every) {
        const last = await okAt(id);
        const age = Date.now() - last;
        if (!s.timed) {
            s.timed = true;
            const wait = Math.min(s.every - age, s.every);
            if (wait > 0 && age < s.every) {
                await new Promise((r) => setTimeout(r, wait).unref());
                // Пока ждали, проход мог пройти по «Запустить сейчас» — тогда этот не нужен: второй подряд был бы лишним
                if (await okAt(id) > last) return undefined;
            }
        } else if (age < s.every / 2) return undefined;
    }
    return runners[id]('timer');
}

function schedule(id, { every = 0, first = 0 } = {}) {
    sched[id] = { every, first, t0: Date.now() };
}

function runner(id, fn) { runners[id] = fn; }

// Дольше «Запустить сейчас» ничего не знает: окно подтверждения берёт цифры у службы, а не из шаблона
function setInfo(id, fn) { infos[id] = fn; }
function setPolls(fn) { polls = fn; }

// Когда таймер службы сработает в следующий раз: сначала first, потом каждые every от t0 (таймеры ставятся парой)
function nextAt(id, now = Date.now()) {
    const s = sched[id];
    if (!s || (!s.every && !s.first)) return 0;
    if (s.first && now < s.t0 + s.first) return s.t0 + s.first;
    if (!s.every) return 0;
    return s.t0 + Math.ceil((now - s.t0 + 1) / s.every) * s.every;
}

// Почему «Запустить сейчас» нельзя (или '' — можно). until — до когда, если причина в паузе сайта
async function gate(id, now = Date.now()) {
    const c = CATALOG[id];
    if (!c) return { reason: 'unknown' };
    const { OFFLINE, SITE_CHECKS } = require('../config/index.js');
    if (c.net && OFFLINE) return { reason: 'offline' };
    if (c.sites && !SITE_CHECKS) return { reason: 'site-checks-off' };
    if (c.mode === 'none' || c.mode === 'check') return { reason: 'no-button' };
    if (!runners[id]) return { reason: 'unavailable' };
    if (c.key && !require('../utils/secrets.js').secret(c.key)) return { reason: 'no-key' };
    if (id === 'lookup' && require('./scraper.js').paused) return { reason: 'lookup-paused' };
    if (c.site) {
        const pace = (await require('../utils/sitePace.js').status(now)).find((x) => x.site === c.site);
        if (pace?.pausedUntil) return { reason: 'paused', until: pace.pausedUntil };
        if (pace && pace.back >= pace.cap) return { reason: 'cap' };
    }
    return { reason: '' };
}

// «Запустить сейчас»: ответ сразу, ход видно по report(). Платное и долгое — только когда окно подтверждения прошло (confirmed)
async function runNow(id, { confirmed = false } = {}) {
    if (!CATALOG[id]) return { status: 404, error: 'Такой задачи нет' };
    if (running.has(id)) return { status: 409, reason: 'running', error: 'Уже идёт' };
    // Полная проверка идёт по тем же службам: вторая просьба поверх неё склеилась бы с её шагом
    if (running.has('full')) return { status: 409, reason: 'busy', error: 'Идёт полная проверка библиотеки' };
    const g = await gate(id);
    if (g.reason) return { status: 409, ...g, error: 'Сейчас нельзя' };
    if (CATALOG[id].mode === 'confirm' && !confirmed) return { status: 409, reason: 'confirm', error: 'Нужно подтверждение' };
    runners[id]('manual').catch((e) => console.error(`[Задачи] ${id}:`, e.message));
    return { status: 200, started: true };
}

// Строки, старше срока и сверх ROWS_MAX, — долой; база зовёт при каждом запуске (db — её собственная: get() ещё пуст)
async function prune(now = Date.now(), database = db()) {
    await database.run('DELETE FROM jobs_log WHERE at < ?', [now - KEEP_MS]);
    await database.run('DELETE FROM jobs_log WHERE id NOT IN (SELECT id FROM jobs_log ORDER BY id DESC LIMIT ?)', [ROWS_MAX]);
}

// Сервер перезапустили посреди прохода: тот проход не кончился никогда, а не «идёт» (база зовёт при каждом запуске)
async function markInterrupted(database = db()) {
    await database.run("UPDATE jobs_log SET state = 'interrupted', ended = at WHERE ended = 0");
}

const parse = (s) => { try { return JSON.parse(s) || null; } catch { return null; } };
const shape = (r) => r && ({ id: r.id, at: r.at, ended: r.ended, state: r.state, by: r.by, summary: parse(r.summary), error: r.error || '' });

// Для вкладки: список задач (последний проход, полоса из 30, следующий срок, можно ли запустить) и итоги
async function report({ now = Date.now() } = {}) {
    const database = db();
    const lasts = {};
    const strips = {};
    const counts = {};
    if (database) {
        const rows = await database.all(`SELECT * FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY job ORDER BY id DESC) AS n FROM jobs_log WHERE at >= ?) WHERE n <= 30 ORDER BY id DESC`, [now - KEEP_MS]);
        for (const r of rows) {
            if (r.n === 1) lasts[r.job] = r;
            // Идущая строка в полосу не входит: у неё ещё нет исхода
            if (r.state !== 'running') (strips[r.job] ??= []).push(r.state);
        }
        for (const r of await database.all('SELECT job, COUNT(*) AS n FROM jobs_log WHERE at >= ? GROUP BY job', [now - KEEP_MS])) counts[r.job] = r.n;
    }
    const jobs = [];
    for (const id of Object.keys(CATALOG)) {
        const c = CATALOG[id];
        let last = shape(lasts[id]);
        // Пустой проход свежее записанного — «когда шла» берём из памяти
        const q = lastRun[id];
        if (q && (!last || q.at > last.at) && !running.has(id)) last = { id: 0, at: q.at, ended: q.ended, state: q.state, by: q.by, summary: null, error: '', quiet: true };
        // «Идёт» — только то, что идёт в этом процессе: строка без конца от прошлого запуска — «оборвано», а не «идёт»
        if (last?.state === 'running' && !running.has(id)) last = null;
        const g = await gate(id, now);
        const s = sched[id];
        jobs.push({
            id, group: c.group, mode: c.mode, paid: !!c.paid,
            every: s?.every || 0, next: nextAt(id, now),
            // Выключена по условию — а не просто «кнопки нет»
            off: ['offline', 'site-checks-off', 'option-off'].includes(g.reason) ? g.reason : '',
            blocked: g.reason && !['no-button', 'unavailable'].includes(g.reason) ? g.reason : '', until: g.until || 0,
            running: running.has(id) ? running.get(id) : null,
            last: last?.state === 'running' ? { ...last, ended: 0 } : last,
            strip: strips[id] || [], runs: counts[id] || 0,
        });
    }
    const live = await Promise.resolve().then(() => polls()).catch(() => []);
    return {
        now, keepDays: KEEP_MS / 86400e3,
        jobs, polls: live,
        totals: {
            running: jobs.filter((j) => j.running).length,
            error: jobs.filter((j) => !j.running && j.last?.state === 'error').length,
            runs: jobs.reduce((n, j) => n + j.runs, 0),
        },
    };
}

// История одной задачи: страница строк, новые сверху; before — id последней строки прежней страницы
async function history(id, { before = 0, limit = PAGE } = {}) {
    const database = db();
    if (!CATALOG[id] || !database) return { rows: [], more: false };
    const take = Math.min(100, Math.max(1, limit));
    const rows = await database.all(`SELECT * FROM jobs_log WHERE job = ?${before > 0 ? ' AND id < ?' : ''} ORDER BY id DESC LIMIT ?`,
        before > 0 ? [id, before, take + 1] : [id, take + 1]);
    return { rows: rows.slice(0, take).map(shape), more: rows.length > take };
}

// Цифры для окна подтверждения: числа берёт сама служба, не шаблон
async function info(id) {
    if (!CATALOG[id] || !infos[id]) return null;
    return Promise.resolve(infos[id]()).catch(() => null);
}

// Одна запись про прогон, который ведёт не wrap (полная проверка: один прогон на все шаги)
function begin(id, by, opts = {}) {
    let done;
    let fail;
    const finished = new Promise((res, rej) => { done = res; fail = rej; });
    const p = track(id, by, () => finished, opts).catch(() => {});
    return { end: (result, err) => { if (err) fail(err); else done(result); return p; } };
}

module.exports = { markInterrupted, track, wrap, schedule, runner, setInfo, setPolls, nextAt, gate, runNow, prune, report, history, info, begin, summarize, CATALOG, STATES, BYS, SUM_KEYS, ROWS_MAX, KEEP_MS };
