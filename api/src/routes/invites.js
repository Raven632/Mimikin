const crypto = require('crypto');
const gameAccess = require('../services/gameAccess.js');
const others = require('../services/others.js');
const sessions = require('../utils/sessions.js');
const { isGameId } = require('./play.js');

// «Позвать играть»: один человек зовёт другого в игру, которая открыта им обоим. Два вида: «рядом» (каждый в своей игре, встретятся
// призраками) и «вместе» (комната «Играть вместе» хозяина). Приглашение — только память, как и всё «онлайн»: перезапуск сервера их
// сбрасывает, а страница после переподключения спрашивает список заново (inv:list).
//
// Правила:
// - позвать можно только того, кому игра открыта (together.deps.people: без хозяина, без блокировок в обе стороны) и самому иметь
//   игру. «Нет такого человека», «ему закрыта игра», «заблокирован», «это я» — один и тот же ответ 'not-found', и получателю при этом
//   ничего не уходит;
// - живёт 15 минут. «Вместе» кончается раньше, если хозяин закрыл комнату; право войти в комнату по приглашению (room.invited) живёт
//   столько же и снимается, когда приглашение отозвано. Одно открытое приглашение на пару «кто → кого»: новое заменяет старое;
// - статус у позвавшего честный: «отправляю» → «показано» (страница получателя показала его на видимом экране и ответила inv:seen)
//   или, если за 15 с этого нет, «пока не дошло». Позднее «показано» всё равно приходит, пока приглашение живёт;
// - скрытому получателю («Меня видно» выключено) позвавший видит «отправлено» до ответа: по «показано» и «не дошло» было бы видно,
//   в сети ли скрытый человек. Ответ (да, не сейчас) и конец приглашения показываются как есть;
// - не больше 10 приглашений в час с человека, 3 в час на одну пару, 30 inv:people и 60 остальных inv:* в минуту с сокета,
//   сообщение до 512 байт. Считаются только запросы, прошедшие проверку доступа: по пределу не угадать, кто и что открыто;
// - игра, скрытая кем-то из двоих («Скрыть игру от других»), — как закрытая: позвать в неё нельзя, открытое приглашение гаснет;
// - блокировка и закрытый доступ гасят открытые приглашения сразу (recheck). Обычные отказ и срок — тоже конец: позвавшему «истекло».
//
// События игрока: inv:people {game}, inv:send {to, game, kind, room?}, inv:seen {id}, inv:answer {id, yes}, inv:cancel {id}, inv:list.
// Сервер → игрок: inv:new (получателю), inv:gone {id, why} (получателю), inv:status (позвавшему).
const invites = new Map();        // номер → { id, from, fromName, to, toName, game, title, kind, room, at, until, state, answer, timer }

// Времена в объекте, чтобы тесты не ждали по-настоящему
const TIMING = { SEEN_MS: 15e3, TTL_MS: 15 * 60e3 };
const MAX_SEND_HOUR = 10;         // с человека
const MAX_PAIR_HOUR = 3;          // на пару
const MAX_PEOPLE_MIN = 30;
const MAX_OTHER_MIN = 60;
const MAX_MSG = 512;
const HOUR = 3600e3;
const SWEEP_MS = 5e3;

const deps = {
    now: () => Date.now(),
    may: (userId, game) => gameAccess.may({ id: userId, isOwner: userId === sessions.OWNER }, game).catch(() => false),
    // Кто кого видит и как зовут (services/others.js)
    privacy: others,
    // Кому игра открыта, кроме позвавшего и заблокированных; название игры. server.js подставляет настоящие (routes/together.js)
    people: async () => [],
    titleOf: async (game) => game,
    // «Вместе»: пустить в комнату по приглашению / снять право / жива ли комната (routes/together.js)
    roomInvite: async () => null,
    roomUninvite: () => {},
    roomAlive: () => false,
    // Есть ли у получателя страница, которая успеет ответить «показано»: тогда ждём SEEN_MS, а нет — «пока не дошло» сразу
    online: () => false,
    // Виден ли человек смотрящему и он здесь (routes/presence.js)
    isHere: async () => false,
};

let ioRef = null;
let sweeper = null;
const rand = (n) => crypto.randomBytes(n).toString('base64url');

const counters = new Map();       // ключ → { at, n, ms }
function tooMany(key, max, ms) {
    const now = deps.now();
    const c = counters.get(key);
    if (!c || now - c.at > ms) { counters.set(key, { at: now, n: 1, ms }); return false; }
    c.n++;
    return c.n > max;
}

const toUser = (id, event, data) => ioRef?.to(`user:${id}`).emit(event, data);
const toView = (inv) => ({ id: inv.id, from: { id: inv.from, name: inv.fromName }, game: inv.game, title: inv.title, kind: inv.kind, ...(inv.kind === 'together' ? { room: inv.room } : {}), until: inv.until });
const fromView = (inv, status) => ({ id: inv.id, to: inv.to, name: inv.toName, game: inv.game, title: inv.title, kind: inv.kind, ...(inv.kind === 'together' ? { room: inv.room } : {}), until: inv.until, status });
// Что видит позвавший: ответ как есть; иначе состояние доставки — но скрытому получателю только «отправлено»
const statusOf = (inv) => inv.answer || (deps.privacy.visibleTo(inv.from, inv.to) ? inv.state : 'sent');
const push = (inv, status) => toUser(inv.from, 'inv:status', fromView(inv, status || statusOf(inv)));

// Приглашения нет: получателю — «ушло», позвавшему — причина (expired | ended | cancelled | replaced)
function finish(inv, why) {
    if (invites.get(inv.id) !== inv) return;
    invites.delete(inv.id);
    clearTimeout(inv.timer);
    toUser(inv.to, 'inv:gone', { id: inv.id, why });
    toUser(inv.from, 'inv:status', fromView(inv, why));
    idle();
}

// За SEEN_MS страница получателя не ответила «показано» (или страницы нет вовсе): «пока не дошло», приглашение ждёт до конца срока
async function decide(inv) {
    if (invites.get(inv.id) !== inv || inv.state !== 'sending') return;
    clearTimeout(inv.timer);
    await deps.privacy.ready();
    // Пока ждали, страница могла ответить «показано» или приглашение кончилось
    if (invites.get(inv.id) !== inv || inv.state !== 'sending') return;
    inv.state = 'none';
    push(inv);
}

// Игру скрыл любой из двоих: ни приглашения с её названием, ни права войти
const hiddenIn = (game, ...ids) => ids.some((id) => deps.privacy.hiddenGame(id, game));

// Доступ или блокировка поменялись (userId — только его приглашения): у кого пропала игра или появилась блокировка, тех больше нет
async function recheck(userId) {
    if (!invites.size) return;
    await deps.privacy.ready();
    for (const inv of [...invites.values()]) {
        if (userId && inv.from !== userId && inv.to !== userId) continue;
        if (!(await deps.may(inv.from, inv.game)) || !(await deps.may(inv.to, inv.game)) || deps.privacy.blocked(inv.from, inv.to) || hiddenIn(inv.game, inv.from, inv.to)) {
            if (inv.kind === 'together') deps.roomUninvite(inv.room, inv.to);
            finish(inv, 'expired');
        }
    }
}

// Раз в 5 с, пока есть приглашения или счётчики: истёкшие и «комната закрыта»; старые часовые счётчики
function sweep() {
    const now = deps.now();
    for (const inv of [...invites.values()]) {
        if (inv.until < now) finish(inv, 'expired');
        else if (inv.kind === 'together' && !deps.roomAlive(inv.room)) finish(inv, 'ended');
    }
    for (const [k, c] of counters) if (now - c.at > c.ms) counters.delete(k);
    idle();
}
function startSweeper() {
    if (sweeper) return;
    sweeper = setInterval(sweep, SWEEP_MS);
    sweeper.unref?.();
}
function stopSweeper() {
    if (sweeper) clearInterval(sweeper);
    sweeper = null;
}
const idle = () => { if (!invites.size && !counters.size) stopSweeper(); };

function attach(io, socket, person) {
    ioRef = io;
    const userId = person.userId;
    // Ошибка в обработчике не роняет сокет; ack — всегда функция. kind: общий счёт «остальных» inv:* считается здесь же
    const on = (event, fn, own) => socket.on(event, (msg, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        let size = 0;
        try { size = JSON.stringify(msg ?? null).length; } catch { return reply({ error: 'bad' }); }
        if (size > MAX_MSG) return reply({ error: 'bad' });
        if (!own && tooMany(`any:${socket.id}`, MAX_OTHER_MIN, 60e3)) return reply({ error: 'slow' });
        Promise.resolve().then(() => fn(msg && typeof msg === 'object' ? msg : {}, reply)).catch((e) => {
            console.error('[Приглашения]', event, e.message);
            reply({ error: 'failed' });
        });
    });
    const notFound = (ack) => ack({ error: 'not-found' });
    const mine = (id) => { const inv = typeof id === 'string' ? invites.get(id) : null; return inv || null; };

    // { game } → { people: [{ id, name, here }] }: кого можно позвать в эту игру; кто сейчас здесь — первыми
    on('inv:people', async (msg, ack) => {
        if (tooMany(`people:${socket.id}`, MAX_PEOPLE_MIN, 60e3)) return ack({ error: 'slow' });
        await deps.privacy.ready();
        if (typeof msg.game !== 'string' || !isGameId(msg.game) || !(await deps.may(userId, msg.game))) return notFound(ack);
        const list = await deps.people(msg.game, userId);
        const people = [];
        for (const p of list) {
            if (deps.privacy.blocked(userId, p.id)) continue;
            people.push({ id: p.id, name: p.name, here: !!(await deps.isHere(userId, p.id)) });
        }
        people.sort((a, b) => Number(b.here) - Number(a.here) || a.name.localeCompare(b.name));
        ack({ people });
    }, true);

    // { to, game, kind, room? } → { ok, invite } | { error: 'not-found' | 'slow' | 'bad' }
    on('inv:send', async (msg, ack) => {
        const { to, game, kind, room } = msg;
        if (!['nearby', 'together'].includes(kind) || typeof game !== 'string' || !isGameId(game) || typeof to !== 'string' || !to || to.length > 40) return ack({ error: 'bad' });
        if (kind === 'together' && (typeof room !== 'string' || !room || room.length > 20)) return ack({ error: 'bad' });
        await deps.privacy.ready();
        // Любой отказ ниже — одинаковое «нет»: по ответу не узнать, есть ли человек, открыта ли ему игра и не заблокированы ли мы
        if (to === userId || !(await deps.may(userId, game))) return notFound(ack);
        const target = (await deps.people(game, userId)).find((p) => p.id === to);
        if (!target || deps.privacy.blocked(userId, to) || hiddenIn(game, userId, to)) return notFound(ack);
        if (tooMany(`send:${userId}`, MAX_SEND_HOUR, HOUR) || tooMany(`pair:${userId}>${to}`, MAX_PAIR_HOUR, HOUR)) return ack({ error: 'slow' });
        const until = deps.now() + TIMING.TTL_MS;
        let roomGame = game;
        if (kind === 'together') {
            // Пустить в комнату может только сокет её хозяина; чужой номер и закрытая комната — то же «нет»
            const r = await deps.roomInvite(room, socket.id, userId, to, until);
            if (!r) return notFound(ack);
            roomGame = r.game;
            // Комната в другой игре, чем в запросе, — проверка скрытия по настоящей игре; право входа уже выдано, снимаем
            if (roomGame !== game && hiddenIn(roomGame, userId, to)) { deps.roomUninvite(room, to); return notFound(ack); }
        }
        const [title, fromName] = await Promise.all([deps.titleOf(roomGame), deps.privacy.displayName(userId)]);
        if (socket.disconnected) return notFound(ack);
        // Одно открытое на пару: новое заменяет старое. Если комната та же, право входа уже продлено выше и снимать его нельзя
        for (const old of [...invites.values()]) {
            if (old.from !== userId || old.to !== to) continue;
            if (old.kind === 'together' && !(kind === 'together' && old.room === room)) deps.roomUninvite(old.room, to);
            finish(old, 'replaced');
        }
        const inv = { id: rand(9), from: userId, fromName, to, toName: target.name, game: roomGame, title, kind, room: kind === 'together' ? room : '', at: deps.now(), until, state: 'sending', answer: '', timer: null };
        invites.set(inv.id, inv);
        startSweeper();
        toUser(to, 'inv:new', toView(inv));
        // Страницы у получателя нет — ждать «показано» не от кого: решаем сразу
        if (!deps.online(to)) decide(inv).catch((e) => console.error('[Приглашения]', e.message));
        else { inv.timer = setTimeout(() => decide(inv).catch((e) => console.error('[Приглашения]', e.message)), TIMING.SEEN_MS); inv.timer.unref?.(); }
        ack({ ok: true, invite: fromView(inv, statusOf(inv)) });
    });

    // { id }: страница получателя показала приглашение на видимом экране. Чужое и неизвестное молча игнорируется
    on('inv:seen', async (msg) => {
        const inv = mine(msg.id);
        await deps.privacy.ready();
        if (!inv || inv.to !== userId || !['sending', 'none'].includes(inv.state)) return;
        clearTimeout(inv.timer);
        inv.state = 'seen';
        push(inv);
    });

    // { id, yes } → { ok, game, kind, room? } | { error: 'gone' }. Отвечает только получатель; на «да» доступ и комната проверяются заново
    on('inv:answer', async (msg, ack) => {
        const inv = mine(msg.id);
        if (!inv || inv.to !== userId || typeof msg.yes !== 'boolean') return ack({ error: 'gone' });
        await deps.privacy.ready();
        if (invites.get(inv.id) !== inv) return ack({ error: 'gone' });
        if (msg.yes) {
            if (!(await deps.may(inv.to, inv.game)) || !(await deps.may(inv.from, inv.game)) || deps.privacy.blocked(inv.from, inv.to) || hiddenIn(inv.game, inv.from, inv.to)) { finish(inv, 'expired'); return ack({ error: 'gone' }); }
            if (inv.kind === 'together' && !deps.roomAlive(inv.room)) { finish(inv, 'ended'); return ack({ error: 'gone' }); }
        }
        if (invites.get(inv.id) !== inv) return ack({ error: 'gone' });
        inv.answer = msg.yes ? 'yes' : 'no';
        invites.delete(inv.id);
        clearTimeout(inv.timer);
        // «Не сейчас»: входить в комнату по этому приглашению незачем. «Да» — запись остаётся до срока, tg:join по номеру должен пройти
        if (!msg.yes && inv.kind === 'together') deps.roomUninvite(inv.room, inv.to);
        push(inv);
        // Остальные устройства получателя: приглашение уже отвечено
        ioRef?.to(`user:${inv.to}`).except(socket.id).emit('inv:gone', { id: inv.id, why: 'answered' });
        idle();
        ack({ ok: true, game: inv.game, kind: inv.kind, ...(inv.kind === 'together' ? { room: inv.room } : {}) });
    });

    // { id }: позвавший отозвал. «Вместе» — заодно снимается право войти, если человек ещё не входил
    on('inv:cancel', async (msg, ack) => {
        const inv = mine(msg.id);
        if (!inv || inv.from !== userId) return ack({ error: 'gone' });
        if (inv.kind === 'together') deps.roomUninvite(inv.room, inv.to);
        finish(inv, 'cancelled');
        ack({ ok: true });
    });

    // Страница после (пере)подключения: что мне пришло и что я отправил
    on('inv:list', async (msg, ack) => {
        await deps.privacy.ready();
        const mineIn = [], mineOut = [];
        for (const inv of invites.values()) {
            if (inv.to === userId) mineIn.push(toView(inv));
            if (inv.from === userId) mineOut.push(fromView(inv, statusOf(inv)));
        }
        ack({ in: mineIn, out: mineOut });
    });

    // Приглашения принадлежат человеку, а не сокету; уходят только счётчики сокета
    socket.on('disconnect', () => {
        for (const k of ['any', 'people']) counters.delete(`${k}:${socket.id}`);
    });
}

module.exports = { attach, recheck, sweep, decide, invites, deps, counters, TIMING, MAX_SEND_HOUR, MAX_PAIR_HOUR, MAX_PEOPLE_MIN, MAX_OTHER_MIN, MAX_MSG, stopSweeper, sweeperActive: () => !!sweeper };
