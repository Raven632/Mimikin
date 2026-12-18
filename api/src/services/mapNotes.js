const crypto = require('crypto');
const dbService = require('../db/database.js');
const gameAccess = require('./gameAccess.js');
const others = require('./others.js');
const sessions = require('../utils/sessions.js');

// Записки на карте. Где люди ходят, нигде не хранится (routes/ghosts.js, шапка): здесь лежит только клетка, которую автор выбрал сам
// кнопкой, и её время наружу не отдаётся. Текста у записки нет — только номер шаблона и номер слова; тексты на языке читателя
// подставляет игра (rpg-fixes.js). Поэтому модерации нет: удаляет только автор.
//
// Правила видимости — как у призраков (services/others.js):
// - записку не оставить и не увидеть, если человек сам невидим или скрыл эту игру;
// - читателю не видны записки тех, с кем у него блокировка (в любую сторону), закрытых людей и тех, кому игра больше не открыта;
// - автор подписан, только если сам так выбрал и сейчас виден в этой игре; иначе — «кто-то»;
// - «помогло» — только число. Кто нажал, лежит в базе, но наружу не уходит.
//
// Номера шаблонов и слов идут в базу и по сети: ТОЛЬКО ДОПИСЫВАТЬ В КОНЕЦ, не переставлять (список текстов — rpg-fixes.js, UI_TEXT)
const TPL_N = 11;
const WORD_N = 20;
const NEEDS_WORD = new Set([1, 2, 3, 4, 5]);         // у остальных шаблонов слова нет
const SPOIL_WORDS = [17, 18];                        // «сцена», «концовка»: при «Без спойлеров» их записки не показываются
const LIMIT = { MAP: 3, GAME: 40, DAY: 15, SHOWN: 60 };
const DAY_MS = 24 * 3600e3;
// Отпечаток карты — как fpOf в api/public/ghosts.js: версия:карта:ширинаxвысотаxнабор тайлов
const FP = /^(\d{1,12}):(\d{1,6}):(\d{1,4})x(\d{1,4})x(\d{1,6})$/;
const ID = /^[\w-]{12}$/;

const deps = {
    now: () => Date.now(),
    may: (userId, game) => gameAccess.may({ id: userId, isOwner: userId === sessions.OWNER }, game).catch(() => false),
    // Кто кого видит и как зовут: тесты подставляют свой; настоящий читает память и ждёт ready()
    privacy: others,
};
const db = () => dbService.get();

const newId = () => crypto.randomBytes(9).toString('base64url');

// Авторы, чьи записки ещё живые: владелец и люди без закрытого входа; и кому игра ещё открыта
async function liveAuthors(game, ids) {
    const rows = await db().all("SELECT id FROM users WHERE state = ''");
    const active = new Set([sessions.OWNER, ...rows.map((r) => r.id)]);
    const out = new Set();
    for (const id of new Set(ids)) if (active.has(id) && await deps.may(id, game)) out.add(id);
    return out;
}

// Может ли читатель видеть записку этого автора (для списка и для «помогло»)
const readable = (viewer, author, live) => live.has(author) && !deps.privacy.blocked(viewer, author);

// Записки карты для читателя. nospoil — страница игры запущена «Без спойлеров»: записки со словами-спойлерами не отдаём (слой в игре
// их ещё и сам отсеивает; здесь второй замок). Автора, время и id людей наружу не отдаём
async function list(viewer, game, fp, { nospoil = false } = {}) {
    await deps.privacy.ready();
    if (!FP.test(String(fp || '')) || !deps.privacy.liveIn(viewer, game)) return [];
    const rows = await db().all(
        'SELECT id, x, y, author, named, tpl, word, json_array_length(helped) AS n, helped, created_at FROM map_notes WHERE game_id = ? AND fp = ?', [game, fp]
    );
    const live = await liveAuthors(game, rows.map((r) => r.author));
    const shown = rows
        .filter((r) => readable(viewer, r.author, live) && !(nospoil && SPOIL_WORDS.includes(r.word)))
        // Сначала те, что помогли чаще, потом свежие; показываем не больше LIMIT.SHOWN
        .sort((a, b) => b.n - a.n || b.created_at - a.created_at)
        .slice(0, LIMIT.SHOWN);
    const names = await deps.privacy.namesOf(shown.filter((r) => r.named && deps.privacy.liveIn(r.author, game)).map((r) => r.author));
    return shown.map((r) => ({
        id: r.id, x: r.x, y: r.y, t: r.tpl, w: r.word,
        by: r.named && names.has(r.author) ? names.get(r.author) : '',
        n: r.n, mine: r.author === viewer, me: JSON.parse(r.helped || '[]').includes(viewer),
    }));
}

// Оставить записку на клетке. { note } или { error: 'bad' | 'hidden' | 'full-map' | 'full-game' | 'slow' }.
// Вторая записка на той же клетке заменяет первую (текст, подпись) и сбрасывает «помогло». Пределы считаются «посчитали — вставили»:
// две записки в одну долю секунды могут пройти сверх предела на одну — для шаблонных записок это терпимо
async function add(author, game, body = {}) {
    await deps.privacy.ready();
    if (!deps.privacy.liveIn(author, game)) return { error: 'hidden' };
    const m = FP.exec(typeof body.fp === 'string' ? body.fp : '');
    const { x, y, t, w = 0 } = body;
    if (!m || ![x, y, t, w].every(Number.isInteger) || x < 0 || y < 0 || x >= Number(m[3]) || y >= Number(m[4])) return { error: 'bad' };
    if (t < 1 || t > TPL_N) return { error: 'bad' };
    if (NEEDS_WORD.has(t) ? w < 1 || w > WORD_N : w !== 0) return { error: 'bad' };
    const named = body.named === true ? 1 : 0;
    const now = deps.now();
    const same = await db().get('SELECT 1 AS k FROM map_notes WHERE game_id = ? AND fp = ? AND x = ? AND y = ? AND author = ?', [game, body.fp, x, y, author]);
    if (!same) {
        const count = async (sql, args) => (await db().get(sql, args)).n;
        if (await count('SELECT COUNT(*) AS n FROM map_notes WHERE author = ? AND game_id = ? AND fp = ?', [author, game, body.fp]) >= LIMIT.MAP) return { error: 'full-map' };
        if (await count('SELECT COUNT(*) AS n FROM map_notes WHERE author = ? AND game_id = ?', [author, game]) >= LIMIT.GAME) return { error: 'full-game' };
        if (await count('SELECT COUNT(*) AS n FROM map_notes WHERE author = ? AND created_at > ?', [author, now - DAY_MS]) >= LIMIT.DAY) return { error: 'slow' };
    }
    const id = newId();
    await db().run(
        `INSERT INTO map_notes (game_id, fp, x, y, author, id, named, tpl, word, helped, created_at, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)
         ON CONFLICT(game_id, fp, x, y, author) DO UPDATE SET id = excluded.id, named = excluded.named, tpl = excluded.tpl, word = excluded.word, helped = '[]', at = excluded.at`,
        [game, body.fp, x, y, author, id, named, t, w, now, now]
    );
    const by = named ? (await deps.privacy.namesOf([author])).get(author) : '';
    return { note: { id, x, y, t, w, by, n: 0, mine: true, me: false } };
}

// «Помогло»: один раз с человека, на свою — нельзя. { n } или { error: 'none' | 'own' | 'again' }
async function helped(viewer, game, id) {
    await deps.privacy.ready();
    if (!ID.test(String(id)) || !deps.privacy.liveIn(viewer, game)) return { error: 'none' };
    const row = await db().get('SELECT fp, x, y, author FROM map_notes WHERE id = ? AND game_id = ?', [id, game]);
    if (!row) return { error: 'none' };
    // Чужую, скрытую от читателя, записку «нет такой»: иначе по ответу видно, что за ней стоит
    if (!readable(viewer, row.author, await liveAuthors(game, [row.author]))) return { error: 'none' };
    if (row.author === viewer) return { error: 'own' };
    const done = await db().run(
        `UPDATE map_notes SET helped = json_insert(helped, '$[#]', ?), at = ? WHERE game_id = ? AND fp = ? AND x = ? AND y = ? AND author = ?
         AND NOT EXISTS (SELECT 1 FROM json_each(map_notes.helped) WHERE value = ?)`,
        [viewer, deps.now(), game, row.fp, row.x, row.y, row.author, viewer]
    );
    if (!done.changes) return { error: 'again' };
    const n = (await db().get('SELECT json_array_length(helped) AS n FROM map_notes WHERE game_id = ? AND fp = ? AND x = ? AND y = ? AND author = ?', [game, row.fp, row.x, row.y, row.author])).n;
    return { n };
}

// Убрать свою записку
async function remove(author, game, id) {
    if (!ID.test(String(id))) return false;
    return !!(await db().run('DELETE FROM map_notes WHERE id = ? AND game_id = ? AND author = ?', [id, game, author])).changes;
}

// Все записки человека: сколько и убрать (маршруты /api/map-notes/mine)
const mineCount = async (author) => (await db().get('SELECT COUNT(*) AS n FROM map_notes WHERE author = ?', [author])).n;
const removeMine = async (author) => (await db().run('DELETE FROM map_notes WHERE author = ?', [author])).changes || 0;

module.exports = { list, add, helped, remove, mineCount, removeMine, deps, TPL_N, WORD_N, NEEDS_WORD, SPOIL_WORDS, LIMIT, FP };
