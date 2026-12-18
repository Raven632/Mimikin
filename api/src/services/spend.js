const dbService = require('../db/database.js');
const { peakAt } = require('./llm.js');

// Журнал расходов на нейросеть (таблица llm_log): одна строка — одно дело (перевод игры, вопрос, «Кто есть кто» по игре), а не
// каждый запрос. Тот же вызов кладёт $ в счётчик месяца (translate.addCost): места, где тратят, зовут только его, и один расход
// не пишется дважды. Строки живут год и не больше ROWS_MAX: журнал для показа в «Настройках → Нейросеть», а не счёт
const KINDS = ['translate', 'ask', 'next', 'people', 'names', 'titles', 'about', 'cheats', 'search', 'recap', 'check', 'notes', 'people_auto', 'people_tl'];
const KEEP_MS = 365 * 86400e3;
const ROWS_MAX = 20000;
const OWNER = 'owner';
const isOwner = (p) => !p || p.isOwner || p.id === OWNER;
const userOf = (p) => (typeof p === 'string' ? p || OWNER : isOwner(p) ? OWNER : String(p.id));
const num = (n) => (Number.isFinite(n) ? n : 0);

// Цена, что была на кнопке: кнопка с одной ценой («Найти — около 0,2 ¢», вопрос, «Что делать дальше») берёт из вилки
// [вне пика, в пик] ту, что действует в этот час (usd[peak ? 1 : 0]) — её и пишем. Число — как есть: кнопки с вилкой
// («около $0,01–0,02») обещают её верх, и место передаёт его само
const nowOf = (est, at = Date.now()) => (Array.isArray(est) ? est[peakAt(at) ? 1 : 0] ?? null : est);

// Дело, что тратит. opts: kind, game (id игры или ''), person (человек, 'owner' или id), model, est ($, что обещала цена до начала:
// число или вилка [вне пика, в пик] — тогда по часу начала дела, nowOf), pay (как положить $ в счётчик месяца: у каждого места своя подмена службы перевода в тестах),
// requests/prompt/completion — если их не набирает add. add(r) — на каждый ответ службы, в том числе ошибку (у неё те же cost
// и usage: запрос мог быть оплачен); close() пишет строку один раз. Нет ни запросов, ни денег — строки нет
// Дело ждёт close() (return в finally): иначе «готово» наступает раньше строки журнала, и экран расходов её ещё не видит
function tab(opts) {
    const o = { kind: 'ask', game: '', person: null, model: '', est: null, pay: null, ...opts };
    const row = { requests: 0, failed: 0, prompt: 0, completion: 0, usd: 0, priced: false, at: Date.now(), closed: false };
    return {
        row,
        set(fields) { Object.assign(o, fields); },
        async add(r) {
            // Ошибка без usage — не от службы (запись в базу и т. п.): запросом не считаем
            const asked = !(r instanceof Error) || r.usage || r.cost !== undefined;
            if (asked) row.requests++;
            if (r instanceof Error && asked) row.failed++;
            if (Number.isFinite(r?.cost)) { row.usd += r.cost; row.priced = true; }
            row.prompt += num(r?.usage?.prompt);
            row.completion += num(r?.usage?.completion);
            try { await o.pay?.(r?.cost); } catch { /* счётчик месяца — для показа: сбой базы дело не останавливает */ }
        },
        async close() {
            if (row.closed) return;
            row.closed = true;
            if (!row.requests) return;
            const now = nowOf(o.est, row.at);
            const est = Number.isFinite(now) && now > 0 ? now : null;
            // Журнал только для показа: нет базы или сбой записи — дело на этом не останавливается
            try {
                await dbService.get().run(
                    'INSERT INTO llm_log (at, kind, game_id, user_id, model, requests, failed, prompt, completion, usd, est) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    [row.at, o.kind, o.game || '', userOf(o.person), String(o.model || '').slice(0, 120), row.requests, row.failed, row.prompt, row.completion, row.priced ? row.usd : null, est],
                );
            } catch { /* см. выше */ }
        },
    };
}

// Дело из одного запроса: ответ или ошибка r
async function log(opts, r) {
    const t = tab(opts);
    await t.add(r);
    await t.close();
}

// Старше года и сверх ROWS_MAX — убрать; база зовёт при каждом запуске (db — её собственная: к этому часу get() ещё пуст)
async function prune(now = Date.now(), db = dbService.get()) {
    await db.run('DELETE FROM llm_log WHERE at < ?', [now - KEEP_MS]);
    await db.run('DELETE FROM llm_log WHERE id NOT IN (SELECT id FROM llm_log ORDER BY id DESC LIMIT ?)', [ROWS_MAX]);
}

const dayStart = (now) => { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
const monthStart = (now) => { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };

// Для вкладки: итоги (сегодня, месяц по UTC, как счётчик месяца; по видам за месяц) и страница строк, новые сверху.
// kinds — все виды, у которых в журнале есть хоть одна строка, а не только потраченные в этом месяце: по виду фильтруют
// строки, и первого числа фильтр не должен пустеть, пока прошлые строки ещё в книге. Суммы у вида — за месяц (может быть 0).
// kind — только этот вид; before — id последней строки прежней страницы
async function report({ kind = '', before = 0, limit = 30, now = Date.now() } = {}) {
    const db = dbService.get();
    const sum = (from) => db.get('SELECT COALESCE(SUM(usd), 0) AS usd, COUNT(*) AS jobs FROM llm_log WHERE at >= ?', [from]);
    const [today, month, kinds] = await Promise.all([
        sum(dayStart(now)), sum(monthStart(now)),
        db.all(`SELECT kind, COALESCE(SUM(CASE WHEN at >= ?1 THEN usd END), 0) AS usd, COALESCE(SUM(at >= ?1), 0) AS jobs FROM llm_log
            GROUP BY kind ORDER BY usd DESC, jobs DESC, COUNT(*) DESC, kind`, [monthStart(now)]),
    ]);
    const where = [];
    const args = [];
    if (kind) { where.push('l.kind = ?'); args.push(String(kind)); }
    if (before > 0) { where.push('l.id < ?'); args.push(before); }
    const take = Math.min(100, Math.max(1, limit));
    const rows = await db.all(`SELECT l.id, l.at, l.kind, l.game_id AS game, l.user_id AS user, l.model, l.requests, l.failed, l.prompt, l.completion, l.usd, l.est,
        g.title AS game_title, a.name AS user_name
        FROM llm_log l LEFT JOIN games g ON g.id = l.game_id LEFT JOIN users a ON a.id = l.user_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY l.id DESC LIMIT ?`, [...args, take + 1]);
    const more = rows.length > take;
    return { today, month, kinds, rows: rows.slice(0, take), more };
}

module.exports = { tab, log, prune, report, nowOf, KINDS, userOf, ROWS_MAX, KEEP_MS };
