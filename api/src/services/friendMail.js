const crypto = require('crypto');
const dbService = require('../db/database.js');
const gameAccess = require('./gameAccess.js');
const others = require('./others.js');
const hidden = require('./hidden.js');
const sessions = require('../utils/sessions.js');
const personStores = require('../utils/personStores.js');
const { emitToPerson } = require('../utils/cache.js');

// Советы и картинки друзьям: то, что человек отправил другому человеку сам, нажав кнопку. Ни следов, ни «кто что смотрел» здесь нет.
//
// - Совет: один на (кто, кому, игра) навсегда. Ответы «Спасибо» / «Уже играл» / «Не моё» окончательные; отозвать можно, пока ответа нет.
// - Картинка — ссылка, а не копия: момент читается из хранилища отправителя (убрал момент — пропал и у друга), кадр галереи друг
//   открывает по своему доступу, своему «Не показывать» и своим «Без спойлеров» (последнее — на странице, по правилу замка галереи).
// - Получает только тот, кому игра открыта и с кем нет блокировки в любую сторону. Блокировка тихая: отправителю отвечаем «не найден».
const LINE_MAX = 100;
const CAPTION_MAX = 100;
const REC = { DAY: 20, PAIR_DAY: 5 };
const PIC = { DAY: 30, PAIR_DAY: 10 };
const BURST = 10;                  // отправок в минуту с человека, советов и картинок вместе
const INBOX_MAX = 50;              // картинок у получателя; старшие уходят
const KEEP_MS = 60 * 24 * 3600e3;
const DAY_MS = 24 * 3600e3;
const ANSWERS = ['thanks', 'played', 'nope'];
const ID = /^[\w-]{12}$/;

const deps = {
    now: () => Date.now(),
    privacy: others,
    storesFor: (id) => personStores.storesFor({ id }),
    emit: emitToPerson,
    // Службы кадров галереи (knows, filesWithTags); подставляют маршруты
    gallery: null,
};
const db = () => dbService.get();
const newId = () => crypto.randomBytes(9).toString('base64url');
const opens = (allowed, game) => !allowed || allowed.has(game);

// Без управляющих и невидимых знаков, пробелы схлопнуты, не длиннее max знаков (по символам, не по кодам)
const cleanText = (s, max) => [...String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim()].slice(0, max).join('');

// Игра есть в библиотеке и не на полке (на полку советовать нечего)
const gameOk = async (game) => typeof game === 'string' && !!(await db().get('SELECT 1 AS k FROM games WHERE id = ? AND shelved_at = 0', [game]));

// Люди, которым можно что-то отправить по этой игре: открыта им, нет блокировки, не сам отправитель (services/others.js)
const people = (me, game) => deps.privacy.peopleFor(game, me);

// Не больше BURST отправок в минуту; хранится в памяти, перезапуск счёт не бережёт — это защита от нажатий, не квота
const burst = new Map();
function tooFast(me) {
    const now = deps.now();
    const c = burst.get(me);
    if (!c || now - c.at > 60e3) { burst.set(me, { at: now, n: 1 }); return false; }
    return ++c.n > BURST;
}
const forgetBursts = () => { burst.clear(); };

// Люди, чьи письма ещё живые: владелец и те, у кого вход не закрыт
async function activeIds() {
    const rows = await db().all("SELECT id FROM users WHERE state = ''");
    return new Set([sessions.OWNER, ...rows.map((r) => r.id)]);
}

const countOf = async (sql, args) => (await db().get(sql, args)).n;

// ---- Советы ----
// { ok } или { error: 'not-found' | 'already' | 'slow' | 'bad' }
async function recommend(me, { game, to, line } = {}) {
    await deps.privacy.ready();
    if (line !== undefined && typeof line !== 'string') return { error: 'bad' };
    if (typeof to !== 'string' || !(await gameOk(game)) || !(await people(me, game)).some((p) => p.id === to)) return { error: 'not-found' };
    if (await db().get('SELECT 1 AS k FROM friendmail_recs WHERE from_id = ? AND to_id = ? AND game_id = ?', [me, to, game])) return { error: 'already' };
    const now = deps.now();
    if (tooFast(me)
        || await countOf('SELECT COUNT(*) AS n FROM friendmail_recs WHERE from_id = ? AND created_at > ?', [me, now - DAY_MS]) >= REC.DAY
        || await countOf('SELECT COUNT(*) AS n FROM friendmail_recs WHERE from_id = ? AND to_id = ? AND created_at > ?', [me, to, now - DAY_MS]) >= REC.PAIR_DAY) return { error: 'slow' };
    try {
        await db().run('INSERT INTO friendmail_recs (from_id, to_id, game_id, id, line, created_at, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [me, to, game, newId(), cleanText(line, LINE_MAX), now, now]);
    } catch (e) {
        // Два одновременных совета на одну пару и игру: второй упал на первичном ключе — это тот же «уже»
        if (/UNIQUE|PRIMARY KEY/i.test(e.message)) return { error: 'already' };
        throw e;
    }
    deps.emit(to, 'friendmail-changed', { kind: 'rec' });
    return { ok: true };
}

// Отозвать свой совет, пока нет ответа
async function withdraw(me, game, to) {
    if (typeof to !== 'string') return false;
    const done = await db().run("DELETE FROM friendmail_recs WHERE from_id = ? AND to_id = ? AND game_id = ? AND answer = ''", [me, to, game]);
    if (done.changes) deps.emit(to, 'friendmail-changed', { kind: 'rec' });
    return !!done.changes;
}

// Свои советы по игре: кому и что ответили
async function sent(me, game) {
    await deps.privacy.ready();
    const rows = await db().all('SELECT to_id, answer, created_at, answered_at FROM friendmail_recs WHERE from_id = ? AND game_id = ? ORDER BY created_at', [me, game]);
    // Заблокировавший и закрытый человек не виден: ни имени, ни ответов на старые советы (как в inbox у получателя)
    const active = await activeIds();
    const shown = rows.filter((r) => active.has(r.to_id) && !deps.privacy.blocked(me, r.to_id));
    const names = await deps.privacy.namesOf(shown.map((r) => r.to_id));
    return shown.map((r) => ({ to: r.to_id, name: names.get(r.to_id), answer: r.answer, at: r.answered_at || r.created_at }));
}

// Ответить на совет: только получатель, только открытую ему игру, только пока ответа нет — «Не моё» окончательно. { ok } | null
async function answer(me, id, value, allowed) {
    await deps.privacy.ready();
    if (!ID.test(String(id)) || !ANSWERS.includes(value)) return null;
    const row = await db().get("SELECT from_id, game_id FROM friendmail_recs WHERE id = ? AND to_id = ? AND answer = ''", [id, me]);
    if (!row || !opens(allowed, row.game_id) || deps.privacy.blocked(me, row.from_id) || !(await activeIds()).has(row.from_id)) return null;
    const now = deps.now();
    const done = await db().run("UPDATE friendmail_recs SET answer = ?, answered_at = ?, at = ? WHERE from_id = ? AND to_id = ? AND game_id = ? AND answer = ''", [value, now, now, row.from_id, me, row.game_id]);
    if (!done.changes) return null;
    deps.emit(row.from_id, 'friendmail-answer', { game: row.game_id, name: await deps.privacy.displayName(me), answer: value });
    deps.emit(me, 'friendmail-changed', { kind: 'rec' });
    return { ok: true };
}

// ---- Картинки ----
// Что можно отправить: момент или кадр, который есть у отправителя. { ok, id } | { error: 'not-found' | 'bad' | 'slow' }
async function sendPicture(me, { game, to, kind, ref, caption } = {}) {
    await deps.privacy.ready();
    if ((caption !== undefined && typeof caption !== 'string') || !['mark', 'frame'].includes(kind) || typeof ref !== 'string') return { error: 'bad' };
    if (typeof to !== 'string' || !(await gameOk(game)) || !(await people(me, game)).some((p) => p.id === to)) return { error: 'not-found' };
    if (kind === 'mark') {
        const marks = deps.storesFor(me).marks;
        if (!marks.validId(ref)) return { error: 'bad' };
        const list = await marks.list(game);
        if (!Array.isArray(list) || !list.some((m) => m.id === ref && ['mark', 'shot'].includes(m.kind) && (m.thumb || m.full))) return { error: 'bad' };
    } else if (ref.length > 1000 || ref.includes('..') || ref.startsWith('@web/') || (await deps.gallery?.knows(game, ref).catch(() => null)) !== true) {
        return { error: 'bad' };
    }
    const now = deps.now();
    if (tooFast(me)
        || await countOf('SELECT COUNT(*) AS n FROM friendmail_pics WHERE from_id = ? AND created_at > ?', [me, now - DAY_MS]) >= PIC.DAY
        || await countOf('SELECT COUNT(*) AS n FROM friendmail_pics WHERE from_id = ? AND to_id = ? AND created_at > ?', [me, to, now - DAY_MS]) >= PIC.PAIR_DAY) return { error: 'slow' };
    const id = newId();
    await db().run('INSERT INTO friendmail_pics (id, to_id, from_id, game_id, kind, ref, caption, created_at, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, to, me, game, kind, ref, cleanText(caption, CAPTION_MAX), now, now]);
    // В ящике не больше INBOX_MAX: старшие уходят
    await db().run('DELETE FROM friendmail_pics WHERE to_id = ? AND id NOT IN (SELECT id FROM friendmail_pics WHERE to_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)', [to, to, INBOX_MAX]);
    deps.emit(to, 'friendmail-changed', { kind: 'pic' });
    return { ok: true, id };
}

// Убрать картинку: отправитель — «отменить», получатель — «убрать». Другая сторона узнаёт через friendmail-changed
async function removePicture(me, id) {
    if (!ID.test(String(id))) return false;
    const row = await db().get('SELECT from_id, to_id FROM friendmail_pics WHERE id = ? AND (from_id = ? OR to_id = ?)', [id, me, me]);
    if (!row) return false;
    await db().run('DELETE FROM friendmail_pics WHERE id = ?', [id]);
    deps.emit(row.to_id, 'friendmail-changed', { kind: 'pic' });
    if (row.from_id !== row.to_id) deps.emit(row.from_id, 'friendmail-changed', { kind: 'pic' });
    return true;
}

// Получатель открыл картинки этой игры: бейдж гаснет на всех его устройствах
async function markSeen(me, game) {
    const done = await db().run('UPDATE friendmail_pics SET seen = 1, at = ? WHERE to_id = ? AND game_id = ? AND seen = 0', [deps.now(), me, game]);
    if (done.changes) deps.emit(me, 'friendmail-changed', { kind: 'pic' });
    return true;
}

// Ящик человека. person — req.person (для «Не показывать»), allowed — req.allowed (null или не задан: все игры).
// Что не показывается: игра не открыта, отправитель закрыт или в блокировке, момент уже убран отправителем (строка стирается)
async function inbox(me, person, allowed) {
    await deps.privacy.ready();
    const active = await activeIds();
    const fine = (r) => opens(allowed, r.game_id) && active.has(r.from_id) && !deps.privacy.blocked(me, r.from_id);
    const recs = (await db().all("SELECT id, game_id, from_id, line, created_at FROM friendmail_recs WHERE to_id = ? AND answer = '' ORDER BY created_at DESC", [me])).filter(fine);
    const pics = (await db().all('SELECT id, game_id, from_id, kind, ref, caption, seen, created_at FROM friendmail_pics WHERE to_id = ? ORDER BY created_at DESC', [me])).filter(fine);
    const names = await deps.privacy.namesOf([...recs, ...pics].map((r) => r.from_id));
    const mine = pics.some((p) => p.kind === 'frame') ? await hidden.forPerson(person).catch(() => null) : null;
    const wanted = mine ? (mine.mode === 'hide' ? mine.hide : mine.veil) : [];
    const tagged = new Map();
    const outPics = [];
    for (const p of pics) {
        const base = { id: p.id, game: p.game_id, kind: p.kind, from: { name: names.get(p.from_id) }, caption: p.caption, at: p.created_at, seen: !!p.seen };
        if (p.kind === 'mark') {
            // Отправитель убрал момент — картинки больше нет и у друга
            // Стираем только по ясному «файла нет»; ошибка чтения хранилища — не повод терять картинку: пропускаем до следующего раза
            let file;
            try { file = await deps.storesFor(p.from_id).marks.shot(p.game_id, p.ref); } catch { continue; }
            if (!file) {
                await db().run('DELETE FROM friendmail_pics WHERE id = ?', [p.id]);
                continue;
            }
            outPics.push({ ...base, thumb: `/api/friendmail/picture/${p.id}/thumb`, full: `/api/friendmail/picture/${p.id}/full` });
            continue;
        }
        if (wanted.length && !tagged.has(p.game_id)) tagged.set(p.game_id, await deps.gallery?.filesWithTags(p.game_id, wanted).catch(() => new Map()) || new Map());
        const hit = wanted.length ? mine.match.picture(tagged.get(p.game_id)?.get(p.ref)) : '';
        const urls = { thumb: `/api/gallery/${encodeURIComponent(p.game_id)}/thumb?f=${encodeURIComponent(p.ref)}`, full: `/api/gallery/${encodeURIComponent(p.game_id)}/image?f=${encodeURIComponent(p.ref)}` };
        // «Не показывать» в режиме «убрать»: адресов нет, картинка не загружается; в режиме «размывать» адреса есть, окно её закрывает
        if (hit && mine.mode === 'hide') outPics.push({ ...base, hidden: hit });
        else outPics.push(hit ? { ...base, ...urls, veil: hit } : { ...base, ...urls });
    }
    return {
        recs: recs.map((r) => ({ id: r.id, game: r.game_id, from: { name: names.get(r.from_id) }, line: r.line, at: r.created_at })),
        pics: outPics,
    };
}

// Файл момента для получателя: { file } | null. which — 'thumb' | 'full'
async function pictureFile(me, id, which, allowed) {
    await deps.privacy.ready();
    if (!ID.test(String(id))) return null;
    const row = await db().get("SELECT game_id, from_id, ref FROM friendmail_pics WHERE id = ? AND to_id = ? AND kind = 'mark'", [id, me]);
    if (!row || !opens(allowed, row.game_id) || deps.privacy.blocked(me, row.from_id) || !(await activeIds()).has(row.from_id)) return null;
    const marks = deps.storesFor(row.from_id).marks;
    return (which === 'thumb' ? (await marks.thumb(row.game_id, row.ref)) || (await marks.shot(row.game_id, row.ref)) : await marks.shot(row.game_id, row.ref)) || null;
}

// Раз в шесть часов: картинки и неотвеченные советы старше 60 дней, отвеченные — 60 дней после ответа. Число убранных
async function sweep(now = deps.now()) {
    const cut = now - KEEP_MS;
    const a = await db().run('DELETE FROM friendmail_pics WHERE created_at < ?', [cut]);
    const b = await db().run("DELETE FROM friendmail_recs WHERE (answer = '' AND created_at < ?) OR (answer != '' AND answered_at < ?)", [cut, cut]);
    return (a.changes || 0) + (b.changes || 0);
}

module.exports = {
    recommend, withdraw, sent, answer, sendPicture, removePicture, markSeen, inbox, pictureFile, people, gameOk, sweep, deps, forgetBursts,
    LINE_MAX, CAPTION_MAX, REC, PIC, BURST, INBOX_MAX, KEEP_MS, ANSWERS,
};
