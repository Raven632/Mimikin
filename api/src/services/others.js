const { EventEmitter } = require('events');
const dbService = require('../db/database.js');
const gameAccess = require('./gameAccess.js');
const sessions = require('../utils/sessions.js');
const { flags } = require('../utils/access.js');
const { getIo, emitToPerson } = require('../utils/cache.js');
const { cleanName, foldName } = require('../utils/account.js');

// «Для других»: что другие люди видят о человеке и кого он видит сам. Один модуль на всё «онлайн»: призраки, «Играть вместе» и
// всё, что появится рядом, спрашивают только его. Читают и пишут три таблицы — person_public (имя для других, «меня видно»,
// показ прогресса), person_hidden_games («Скрыть игру от других») и person_blocks (взаимная блокировка). user_id 'owner' — владелец.
//
// Правила:
// - логин другим не показывается никогда: имя для других (displayName) или «#N», где N — стабильный номер (владелец 1, люди от 2
//   по порядку создания, убранные номер сохраняют). Имя не пустое: слой в игре без имени не рисует подпись;
// - всё в памяти (людей единицы), читается один раз (ready). Чтение после ready — синхронное, поэтому тот, кто решает «видно ли»,
//   сначала ждёт ready(), и при сбое загрузки отвечает отказом, а не «видно» (fail closed). До загрузки sync-проверки отвечают «закрыто»;
// - запись одна очередью: база → кэш → событие. Уникальность имён тоже под этой очередью (в базе UNIQUE нет — иначе копия с двумя
//   одинаковыми именами откатила бы всё восстановление); не больше 30 записей в минуту с человека;
// - блокировка взаимная и молчаливая: заблокированному ничего не сообщается. В списке «кого заблокировать» остаются и те, кто
//   заблокировал вас: убери мы их, список выдал бы блокировку;
// - ничего о положении в игре здесь нет: таблицы хранят только выбор человека.
//
// События (events 'changed'): { kind: 'name' | 'visible' | 'share' | 'hidden' | 'block' | 'pref' | 'all', person, other?, game?, name?, key? }.
// Устройствам самого человека после записи уходит account-changed (страница заново спрашивает /me); при блокировке — только ему,
// второй человек не узнаёт

// Булевы столбцы person_public и их значения по умолчанию; новые «для других» переключатели других частей дописываются сюда.
// show_game — называть ли в «Сейчас здесь» игру, в которой человек играет: по умолчанию нет, видно только то, что он в библиотеке
const PREFS = { visible: 1, show_game: 0 };
const NAME_MAX = 24;
const MAX_WRITES = 30;            // записей в минуту с человека

const events = new EventEmitter();
const emit = (e) => {
    try { events.emit('changed', e); } catch (err) { console.error('[Для других]', err.message); }
};

let prefs = new Map();            // id → { shown, visible, share, ...PREFS }
let hidden = new Set();           // 'id|игра'
let blocks = new Set();           // 'кто|кого' как записано, одно направление
let loaded = false;
let loading = null;

const fail = (status, reason) => Object.assign(new Error(reason), { status, reason });
const camel = (s) => s.replace(/_(\w)/, (_, c) => c.toUpperCase());

async function load() {
    const db = dbService.get();
    const [pub, hid, blk] = await Promise.all([
        db.all('SELECT * FROM person_public'),
        db.all('SELECT user_id, game_id FROM person_hidden_games'),
        db.all('SELECT user_id, other_id FROM person_blocks'),
    ]);
    prefs = new Map(pub.map((r) => [r.user_id, r]));
    hidden = new Set(hid.map((r) => `${r.user_id}|${r.game_id}`));
    blocks = new Set(blk.map((r) => `${r.user_id}|${r.other_id}`));
    loaded = true;
}
// Один общий промис; сорвавшаяся загрузка не запоминается — следующий вызов пробует снова
function ready() {
    if (!loading) loading = load().catch((e) => { loading = null; throw e; });
    return loading;
}

// Записи — по одной, в порядке прихода
let tail = Promise.resolve();
const queued = (fn) => { const run = tail.then(fn); tail = run.catch(() => {}); return run; };

// После восстановления копии, переноса при слиянии игр и в тестах: прочитать заново. Через ту же очередь — запись, что уже идёт,
// не должна потерять строку
async function reload() {
    await queued(async () => { loading = null; await ready(); });
    emit({ kind: 'all' });
}

// Запасной ход, если reload() после слияния игр не вышел: кто скрывал прежнюю игру, скрывает и новую в памяти (в базе строка уже есть).
// Без этого сбой чтения открыл бы скрытую игру до перезапуска — единственное место, где ошибка шла бы в сторону «видно»
function hideAlike(fromId, toId) {
    if (!loaded) return;
    for (const k of [...hidden]) if (k.endsWith(`|${fromId}`)) hidden.add(`${k.slice(0, -fromId.length)}${toId}`);
}

// ---- Чтение (после ready) ----
const row = (id) => prefs.get(id);
const pref = (id, key) => {
    if (!loaded) return false;
    const v = row(id)?.[key];
    return !!(v === undefined ? PREFS[key] : v);
};
const hiddenGame = (id, game) => !loaded || hidden.has(`${id}|${game}`);
const liveIn = (id, game) => loaded && pref(id, 'visible') && (!game || !hidden.has(`${id}|${game}`));
const blocked = (a, b) => !loaded || (a !== b && (blocks.has(`${a}|${b}`) || blocks.has(`${b}|${a}`)));
const visibleTo = (viewer, person, game) => viewer === person || (liveIn(person, game) && !blocked(viewer, person));
const shareState = (id) => (loaded && ['on', 'off'].includes(row(id)?.share) ? row(id).share : '');
// «Меня видно другим» выключено — не видно ничего, и прогресса тоже (решение владельца: «вас не видно, и вы никого не видите»):
// невидимый и свой не показывает, и чужой не читает, даже если «Показывать мой прогресс» остался включён
const sharesProgress = (id, game) => shareState(id) === 'on' && pref(id, 'visible') && (!game || !hiddenGame(id, game));

// Номер человека: владелец 1, остальные от 2 по (created_at, id) среди ВСЕХ строк users, убранных тоже: убранный номер не отдаём другому
async function numberOf(id) {
    if (id === sessions.OWNER) return 1;
    const rows = await dbService.get().all('SELECT id FROM users ORDER BY created_at, id');
    const i = rows.findIndex((r) => r.id === id);
    return i < 0 ? 0 : i + 2;
}
const fallbackOf = async (id) => `#${(await numberOf(id)) || '?'}`;

async function displayName(id) {
    await ready();
    return row(id)?.shown || fallbackOf(id);
}
async function namesOf(ids) {
    await ready();
    const out = new Map();
    for (const id of new Set(ids)) out.set(id, row(id)?.shown || (await fallbackOf(id)));
    return out;
}

const personOf = (id) => ({ id, isOwner: id === sessions.OWNER });
const mayOpen = (id, game) => gameAccess.may(personOf(id), game).catch(() => false);

// Люди, кому открыта игра, кроме смотрящего и тех, с кем у него блокировка (в любую сторону). Без учётных записей — никого
async function peopleFor(game, viewer) {
    if (!flags.accountsOn) return [];
    await ready();
    const rows = await dbService.get().all("SELECT id FROM users WHERE state = ''");
    const all = [sessions.OWNER, ...rows.map((r) => r.id)].filter((id) => id !== viewer && !blocked(viewer, id));
    const open = await Promise.all(all.map((id) => mayOpen(id, game)));
    const ids = all.filter((id, i) => open[i]);
    const names = await namesOf(ids);
    return ids.map((id) => ({ id, name: names.get(id) })).sort((a, b) => a.name.localeCompare(b.name));
}

// Кого можно заблокировать: люди, у которых с вами есть хотя бы одна общая существующая игра, без вас и без ВАШИХ блокировок.
// Заблокировавшие вас остаются в списке: иначе по его составу видно, кто вас заблокировал
async function reachable(viewer) {
    if (!flags.accountsOn) return [];
    await ready();
    const db = dbService.get();
    const games = new Set((await db.all('SELECT id FROM games WHERE ready = 1 AND shelved_at = 0')).map((r) => r.id));
    const mine = await gameAccess.allowedIds(personOf(viewer));
    const rows = await db.all("SELECT id FROM users WHERE state = ''");
    const ids = [sessions.OWNER, ...rows.map((r) => r.id)].filter((id) => id !== viewer && !blocks.has(`${viewer}|${id}`));
    const common = [];
    for (const id of ids) {
        const theirs = await gameAccess.allowedIds(personOf(id));
        // null — все игры; общие существующие: есть ли хоть одна, что открыта обоим
        let shared = false;
        for (const g of games) if ((!mine || mine.has(g)) && (!theirs || theirs.has(g))) { shared = true; break; }
        if (shared) common.push(id);
    }
    const names = await namesOf(common);
    return common.map((id) => ({ id, name: names.get(id) })).sort((a, b) => a.name.localeCompare(b.name));
}

// Виден ли прогресс другого: оба показывают его в этой игре, игра открыта обоим, блокировки нет
async function progressVisible(viewer, person, game) {
    await ready();
    if (viewer === person || !sharesProgress(viewer, game) || !sharesProgress(person, game) || blocked(viewer, person)) return false;
    return (await mayOpen(viewer, game)) && (await mayOpen(person, game));
}

// Кого человек заблокировал сам (для экрана «Заблокированные»)
const blockedBy = (id) => [...blocks].filter((k) => k.startsWith(`${id}|`)).map((k) => k.slice(id.length + 1));

async function mine(id) {
    await ready();
    const r = row(id);
    const out = { name: r?.shown || '', fallback: await fallbackOf(id), share: shareState(id) };
    for (const key of Object.keys(PREFS)) out[camel(key)] = pref(id, key);
    out.hidden = [...hidden].filter((k) => k.startsWith(`${id}|`)).map((k) => k.slice(id.length + 1)).sort();
    return out;
}

// ---- Запись ----
const writes = new Map();         // id → { at, n }
function tooMany(id) {
    const now = Date.now();
    const c = writes.get(id);
    if (!c || now - c.at > 60e3) { writes.set(id, { at: now, n: 1 }); return false; }
    c.n++;
    return c.n > MAX_WRITES;
}
const actorChanged = (id) => emitToPerson(id, 'account-changed');

// Имя для других: 1–24 знака, без управляющих и невидимых, не «#число», у другого человека такого же нет (без учёта регистра).
// Логины не сверяем: иначе по ответу можно было бы проверять, есть ли такой логин. Пустое имя — «убрать» (дальше «#N»)
async function checkName(raw, exceptId) {
    await ready();
    if (raw === '') return null;
    const name = cleanName(raw);
    if (!name || [...name].length > NAME_MAX || /[\u0000-\u001f\u007f\p{Cf}]/u.test(name) || /^#\d+$/.test(name)) return { status: 400, reason: 'shown-bad' };
    const key = foldName(name);
    for (const [id, r] of prefs) if (id !== exceptId && r.shown && foldName(r.shown) === key) return { status: 409, reason: 'shown-taken' };
    return null;
}

async function save(id, next) {
    const cols = ['shown', 'share', ...Object.keys(PREFS)];
    const at = Date.now();
    await dbService.get().run(
        `INSERT INTO person_public (user_id, ${cols.join(', ')}, at) VALUES (?, ${cols.map(() => '?').join(', ')}, ?)
         ON CONFLICT(user_id) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}, at = excluded.at`,
        [id, ...cols.map((c) => next[c]), at]
    );
    prefs.set(id, { ...next, user_id: id, at });
}

// { name?: string, visible?: boolean, share?: boolean, … PREFS в camelCase }. Другие типы — 400 'bad'
function setOwn(id, patch = {}) {
    return queued(async () => {
        await ready();
        const keys = Object.keys(PREFS);
        const known = ['name', 'share', ...keys.map(camel)];
        if (typeof patch !== 'object' || patch === null || Object.keys(patch).some((k) => !known.includes(k))) throw fail(400, 'bad');
        if (patch.name !== undefined && typeof patch.name !== 'string') throw fail(400, 'bad');
        for (const k of ['share', ...keys.map(camel)]) if (patch[k] !== undefined && typeof patch[k] !== 'boolean') throw fail(400, 'bad');
        if (tooMany(id)) throw fail(429, 'slow');
        const was = row(id) || {};
        const next = { shown: was.shown || '', share: was.share || '' };
        for (const k of keys) next[k] = was[k] ?? PREFS[k];
        const changed = [];
        if (patch.name !== undefined) {
            const bad = await checkName(patch.name, id);
            if (bad) throw fail(bad.status, bad.reason);
            const shown = patch.name === '' ? '' : cleanName(patch.name);
            if (shown !== next.shown) { next.shown = shown; changed.push({ kind: 'name' }); }
        }
        if (patch.share !== undefined) {
            const share = patch.share ? 'on' : 'off';
            if (share !== next.share) { next.share = share; changed.push({ kind: 'share' }); }
        }
        for (const k of keys) {
            const v = patch[camel(k)];
            if (v === undefined || (v ? 1 : 0) === next[k]) continue;
            next[k] = v ? 1 : 0;
            changed.push({ kind: k === 'visible' ? 'visible' : 'pref', key: k });
        }
        if (changed.length) await save(id, next);
        for (const c of changed) {
            const name = c.kind === 'name' ? next.shown || (await fallbackOf(id)) : undefined;
            emit({ ...c, person: id, ...(name !== undefined ? { name } : {}) });
            if (c.kind === 'name') getIo()?.emit('people-changed');
        }
        actorChanged(id);
        return mine(id);
    });
}

function setHidden(id, game, on) {
    return queued(async () => {
        await ready();
        if (typeof game !== 'string' || typeof on !== 'boolean') throw fail(400, 'bad');
        if (tooMany(id)) throw fail(429, 'slow');
        const key = `${id}|${game}`;
        if (on === hidden.has(key)) return mine(id);
        const db = dbService.get();
        if (on) await db.run('INSERT OR IGNORE INTO person_hidden_games (user_id, game_id, at) VALUES (?, ?, ?)', [id, game, Date.now()]);
        else await db.run('DELETE FROM person_hidden_games WHERE user_id = ? AND game_id = ?', [id, game]);
        if (on) hidden.add(key); else hidden.delete(key);
        emit({ kind: 'hidden', person: id, game });
        actorChanged(id);
        return mine(id);
    });
}

// Блокировка: только тех, кто в reachable(id) (общая игра). Себя и неизвестного — тот же 404. Второй человек ничего не получает
function block(id, other) {
    return queued(async () => {
        await ready();
        if (typeof other !== 'string' || other === id) throw fail(404, 'not-found');
        if (tooMany(id)) throw fail(429, 'slow');
        if (!(await reachable(id)).some((p) => p.id === other)) throw fail(404, 'not-found');
        await dbService.get().run('INSERT OR IGNORE INTO person_blocks (user_id, other_id, at) VALUES (?, ?, ?)', [id, other, Date.now()]);
        blocks.add(`${id}|${other}`);
        emit({ kind: 'block', person: id, other });
        actorChanged(id);
    });
}

// Снять свою блокировку. Если и второй заблокировал этого человека, пара остаётся закрытой
function unblock(id, other) {
    return queued(async () => {
        await ready();
        if (typeof other !== 'string' || !blocks.has(`${id}|${other}`)) throw fail(404, 'not-found');
        if (tooMany(id)) throw fail(429, 'slow');
        await dbService.get().run('DELETE FROM person_blocks WHERE user_id = ? AND other_id = ?', [id, other]);
        blocks.delete(`${id}|${other}`);
        emit({ kind: 'block', person: id, other });
        actorChanged(id);
    });
}

// Тестам: счётчик записей не должен перетекать из теста в тест
const forgetWrites = () => writes.clear();

module.exports = {
    ready, reload, hideAlike, liveIn, hiddenGame, blocked, visibleTo, shareState, sharesProgress, pref, displayName, namesOf, numberOf, peopleFor,
    reachable, progressVisible, mine, blockedBy, checkName, setOwn, setHidden, block, unblock, events, PREFS, NAME_MAX, MAX_WRITES, forgetWrites,
};
