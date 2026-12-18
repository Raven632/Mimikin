const crypto = require('crypto');
const dbService = require('../db/database.js');
const gameAccess = require('../services/gameAccess.js');
const sessions = require('../utils/sessions.js');
const { isGameId } = require('./play.js');
const { shownTitle } = require('../utils/title.js');
const { option, savedOption } = require('../utils/options.js');
const others = require('../services/others.js');
const turn = require('../services/turn.js');

// «Играть вместе»: игра идёт на одном устройстве (хозяин), гости — его второе устройство или другие люди библиотеки, кому эта
// игра открыта, — видят картинку, слышат звук и жмут кнопки. Картинка, звук и нажатия идут напрямую между браузерами (WebRTC);
// сервер только знакомит их. Комната — на вкладку хозяина, всё в памяти, как handoff.js: это «сейчас», не история.
//
// Правила безопасности:
// - хозяин и каждый гость — со входом, и игра им открыта (gameAccess.may). Нет доступа — ответ тот же, что у неверного кода
//   («not-found»): по ответу не узнать, что игра есть. Доступ сверяем снова раз в минуту и когда владелец его поменял (recheck);
// - войти можно по приглашению хозяина, своим же устройством или по короткому коду. Код — только «стук»: чужого пускает хозяин;
//   убранного хозяином (tg:kick) больше не пускает ничто, кроме нового приглашения;
// - имена — имя для других, а не логин; заблокированный хозяином (и хозяин заблокированным) не найдёт комнату, не получит приглашения и не
//   попадёт в список «кого позвать»; в комнате блокировку применяет reblock (services/others.js);
// - сообщения знакомства (SDP, ICE) — только между хозяином и участником одной комнаты и точно в их сокет (io.to(сокет)),
//   не в комнату человека: у хозяина и гостя может быть один человек на двух устройствах. Размер и частота ограничены;
// - гость не получает ни адреса игры, ни её ключа, ни файлов: только поток. Номер участника — свой, не номер сокета;
// - комната кончается: «Закончить», хозяин вышел из игры, его сокет пропал дольше чем на 20 с (переподключение socket.io),
//   выход из библиотеки (сервер рвёт сокет сам — без ожидания), пропал доступ;
// - посредник (services/turn.js): вход на комнату на 12 ч, новый на середине срока (tg:ice хозяину и вошедшим); стучащемуся —
//   ничего; общий секрет и токен — только на сервере.
//
// События (хозяин): tg:host, tg:code, tg:people, tg:invite (только себе; людей зовёт routes/invites.js), tg:admit, tg:deny, tg:mode, tg:kick, tg:end, tg:signal.
// События (гость): tg:join, tg:rejoin, tg:again, tg:ask, tg:leave, tg:signal. Ответы — через ack; новости — tg:*.
// Приглашение — together-invite всем устройствам человека (emit в user:<id>), «подключись к себе» — together-wanted
const rooms = new Map();          // id комнаты → комната (см. newRoom)
const byCode = new Map();         // код → id комнаты
const wanted = new Map();         // сокет своего устройства → { userId, game, at }: ждёт, пока хозяин откроет комнату

// Без 0/O/1/I: код читают с экрана другого устройства. 32 знака — байт делится на них без перекоса
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LEN = 6;
const CODE_TTL = 10 * 60e3;
const INVITE_TTL = 2 * 60e3;
const KNOCK_TTL = 2 * 60e3;
const WANT_TTL = 30e3;
// Сокет пропал — ждём столько, пока socket.io подключится заново; поток идёт напрямую и без сервера
const GRACE_MS = 20e3;
const RECHECK_MS = 60e3;
const MAX_SIGNAL = 64 * 1024;
const MAX_SIGNALS = 200;          // сообщений знакомства в минуту с одного сокета
const MAX_CODE_TRIES = 5;         // попыток кода в минуту у человека
const MAX_GUESTS = 3;             // каждый гость — ещё одно сжатие картинки у хозяина
const MAX_NEW_ROOMS = 10;         // новых комнат в минуту у человека: каждая может стучаться в Cloudflare за входом
// «Вдвоём» (coop): holder здесь — гость, который водит второго героя; остальные гости смотрят
const MODES = ['together', 'turns', 'watch', 'coop'];

// Тестам: своё «сейчас», доступ, имена и список людей без базы
const deps = {
    now: () => Date.now(),
    may: (userId, game) => gameAccess.may({ id: userId, isOwner: userId === sessions.OWNER }, game).catch(() => false),
    // Имя для других, а не логин (services/others.js)
    nameOf: (userId) => others.displayName(userId),
    // Решения «видно ли»: читают память, поэтому хозяин и гость в начале tg:host / tg:join / tg:invite ждут ready()
    ready: () => others.ready(),
    blocked: (a, b) => others.blocked(a, b),
    titleOf: async (game) => {
        const row = await dbService.get().get('SELECT id, title, link, meta_locked FROM games WHERE id = ?', [game]);
        return row ? shownTitle(row).title : game;
    },
    // Люди, кому игра открыта, кроме хозяина и тех, с кем у него блокировка: { id, name }. Без учётных записей — никого
    people: (game, hostId) => others.peopleFor(game, hostId),
    // Временный вход на сервер-посредник для комнаты: { servers, until, next } | { error, next } | null (services/turn.js)
    turn: (label) => turn.issue(label),
    // Человек сейчас в библиотеке и виден смотрящему (routes/presence.js isHere); server.js подставляет
    online: async () => false,
    // Порт встроенного STUN (services/stun.js), 0 — выключен; server.js подставляет настоящий
    stunPort: () => 0,
};

let ioRef = null;
let sweeper = null;

const rand = (n) => crypto.randomBytes(n).toString('base64url');
const newCode = () => Array.from(crypto.randomBytes(CODE_LEN), (b) => ABC[b % ABC.length]).join('');
// Код как его набрали: строчные, пробелы и дефисы («ABC-DEF») — не ошибка
const cleanCode = (v) => (typeof v === 'string' ? v.toUpperCase().replace(/[\s-]/g, '') : '');
const sameText = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
// Что за устройство — для подписи у хозяина («Телефон подключён»). По строке браузера: точнее и не нужно
function deviceOf(ua = '') {
    if (/iPhone|iPod|Android.*Mobile|Mobile.*Firefox/i.test(ua)) return 'phone';
    if (/iPad|Android|Tablet/i.test(ua)) return 'tablet';
    return 'computer';
}

// Как браузерам искать дорогу друг к другу: свой STUN (адрес сервера библиотеки страница подставит сама — тот, по которому её
// открыли: Wi-Fi, Tailscale), сервер-посредник, если задан (turnError — задан, но входа не дали: 'refused' или 'unreachable'),
// и можно ли 60 кадров дома
const iceFor = (room) => ({ stun: deps.stunPort() || 0, turn: room.turn?.servers || null, turnError: room.turn?.error || '', fps60: !!option('together_fps60'),
    // Владелец сам решил (переключатель или .env), а не значение по умолчанию: телефон-хозяин по умолчанию отдаёт 30, по решению — как задано
    fps60Set: savedOption('together_fps60') !== undefined || process.env.TOGETHER_FPS60 !== undefined });

// Состояние комнаты для всех её участников: кто управляет, режим, кто ещё смотрит (только имена)
function stateOf(room) {
    const holder = room.holder === 'host' ? null : room.members.get(room.holder);
    return {
        room: room.id, mode: room.mode, holder: holder ? holder.id : 'host', holderName: holder ? holder.name : room.hostName, guestMenu: room.guestMenu,
        guests: [...room.members.values()].map((m) => ({ id: m.id, name: m.name, device: m.device, same: m.same })),
    };
}
const toSocket = (id, event, data) => { if (id) ioRef?.to(id).emit(event, data); };
function broadcast(room) {
    const st = stateOf(room);
    toSocket(room.host.socket, 'tg:state', st);
    for (const m of room.members.values()) toSocket(m.socket, 'tg:state', st);
}
const hostView = (room) => ({ room: room.id, token: room.host.token, code: room.code, codeUntil: room.codeAt + CODE_TTL, ice: iceFor(room), ...stateOf(room) });
const guestView = (room, m) => ({ room: room.id, member: m.id, token: m.token, game: room.game, title: room.title, host: room.hostName, ice: iceFor(room), state: stateOf(room) });

function setCode(room) {
    byCode.delete(room.code);
    room.code = newCode();
    room.codeAt = deps.now();
    byCode.set(room.code, room.id);
}

// «Вдвоём»: второй герой — один из гостей. Не назначен (или ушёл) — первый вошедший; гостей нет — «host»: ждём или второй геймпад
function pickSecond(room) {
    if (room.mode !== 'coop') return;
    if (room.holder === 'host' || !room.members.has(room.holder)) room.holder = room.members.keys().next().value || 'host';
}

function close(room, why) {
    if (!rooms.has(room.id)) return;
    rooms.delete(room.id);
    if (byCode.get(room.code) === room.id) byCode.delete(room.code);
    for (const m of room.members.values()) toSocket(m.socket, 'tg:end', { room: room.id, why });
    for (const k of room.knocks.values()) toSocket(k.socket, 'tg:denied', { why: 'ended' });
    toSocket(room.host.socket, 'tg:end', { room: room.id, why });
}

// Гостя больше нет: ушёл сам (why пусто — ему ничего не шлём), убран хозяином, пропал доступ или сокет
function dropMember(room, m, why) {
    if (!room.members.delete(m.id)) return;
    if (why) toSocket(m.socket, 'tg:end', { room: room.id, why });
    toSocket(room.host.socket, 'tg:left', { room: room.id, peer: m.id });
    if (room.holder === m.id) room.holder = 'host';
    pickSecond(room);
    broadcast(room);
}

// Пустить гостя. Уже участник с этого сокета — тот же номер (повторное нажатие не плодит гостей)
function admit(room, socketId, userId, name, device) {
    for (const m of room.members.values()) if (m.socket === socketId) return m;
    if (room.members.size >= MAX_GUESTS) return null;
    const m = { id: rand(9), token: rand(18), socket: socketId, person: userId, name, device, same: userId === room.host.person, gone: 0 };
    room.members.set(m.id, m);
    pickSecond(room);
    // Вошедший — свой: вернуться после обрыва (новый код, другая сеть) он может без нового стука
    room.invited.set(userId, Infinity);
    toSocket(room.host.socket, 'tg:peer', { room: room.id, peer: m.id, name: m.name, device: m.device, same: m.same });
    broadcast(room);
    return m;
}

// Своё устройство просило подключиться, а комнаты ещё не было: хозяин открыл её — пускаем сразу
function admitWanted(room) {
    for (const [sock, w] of wanted) {
        if (w.userId !== room.host.person || w.game !== room.game || deps.now() - w.at > WANT_TTL) continue;
        wanted.delete(sock);
        const m = admit(room, sock, w.userId, room.hostName, w.device);
        toSocket(sock, m ? 'tg:admitted' : 'tg:denied', m ? guestView(room, m) : { why: 'full' });
    }
}

// Доступ сверяем снова: у хозяина пропал — комнаты нет; у гостя — он выходит. userId — только комнаты с этим человеком
async function recheck(userId) {
    for (const room of [...rooms.values()]) {
        if (userId && room.host.person !== userId && ![...room.members.values()].some((m) => m.person === userId)) continue;
        if (!(await deps.may(room.host.person, room.game))) { close(room, 'access'); continue; }
        for (const m of [...room.members.values()]) if (!(await deps.may(m.person, room.game))) dropMember(room, m, 'access');
    }
}

// Блокировка между a и b (services/others.js): в комнатах, где один из них хозяин, второй уходит с причиной 'access', его стук и приглашение
// снимаются. Комнаты третьего человека не трогаем: гость с гостем — редкость, а комната принадлежит хозяину. Снятая блокировка никого не
// возвращает: войти можно заново обычным путём
function reblock(a, b) {
    if (a === b || !deps.blocked(a, b)) return;
    for (const room of [...rooms.values()]) {
        const other = room.host.person === a ? b : room.host.person === b ? a : null;
        if (!other) continue;
        for (const m of [...room.members.values()]) if (m.person === other) dropMember(room, m, 'access');
        for (const [id, k] of [...room.knocks]) {
            if (k.userId !== other) continue;
            room.knocks.delete(id);
            toSocket(k.socket, 'tg:denied', { why: 'denied' });
            toSocket(room.host.socket, 'tg:knock-gone', { room: room.id, knock: id });
        }
        room.invited.delete(other);
    }
}

// Имя для других сменилось: у комнат этого хозяина и у его устройств в чужих комнатах — новая подпись у всех
function renamed(person, name) {
    for (const room of rooms.values()) {
        let touched = false;
        if (room.host.person === person) { room.hostName = name; touched = true; }
        for (const m of room.members.values()) if (m.person === person) { m.name = name; touched = true; }
        if (touched) broadcast(room);
    }
}

// Что изменилось в «Для других»: невидимые и скрывшие игру остаются в списке тех, кого можно позвать (приглашение о них ничего не
// выдаёт), блокировка — нет
others.events.on('changed', (e) => {
    if (e.kind === 'name') renamed(e.person, e.name);
    else if (e.kind === 'block') reblock(e.person, e.other);
    else if (e.kind === 'all') {
        for (const room of [...rooms.values()]) {
            const persons = new Set([...room.members.values()].map((m) => m.person));
            for (const k of room.knocks.values()) persons.add(k.userId);
            for (const who of room.invited.keys()) persons.add(who);
            for (const p of persons) reblock(room.host.person, p);
        }
    }
});

// Что видят в комнате про посредника — по нему решаем, слать ли tg:ice
const iceKey = (room) => JSON.stringify([room.turn?.servers || null, room.turn?.error || '']);

// Обновить вход комнаты. Пока старый вход действует, ошибка его не убирает; посредника убрали в настройках (null) — убираем и у
// комнаты. Изменилось то, что видят люди, — tg:ice хозяину и вошедшим (стучащимся и чужим сокетам одного человека — нет)
async function renew(room) {
    const cur = room.turn;
    cur.busy = true;
    const before = iceKey(room);
    let r;
    try { r = await deps.turn(room.id); } catch (e) { console.error('[Вместе]', e.message); r = { error: 'unreachable', next: deps.now() + turn.RETRY_MS }; }
    // Комнаты уже нет, или настройки поменялись, пока ждали (relayChanged дал новую запись): этот ответ устарел
    if (!rooms.has(room.id) || room.turn !== cur) return;
    if (!r) room.turn = null;
    else if (r.error && cur.servers && deps.now() < cur.until) { cur.next = r.next; cur.busy = false; }
    else room.turn = r;
    if (iceKey(room) === before) return;
    const ice = iceFor(room);
    toSocket(room.host.socket, 'tg:ice', { room: room.id, ice });
    for (const m of room.members.values()) toSocket(m.socket, 'tg:ice', { room: room.id, ice });
}

// Посредника поменяли в настройках (или убрали): каждой комнате — новый вход при ближайшем sweep, то есть за 5 секунд.
// Нынешний вход остаётся, пока новый не придёт: гости не остаются без пути
function relayChanged() {
    for (const room of rooms.values()) room.turn = { ...(room.turn || {}), busy: false, next: 0 };
}

// Раз в 5 секунд: пропавшие сокеты дольше 20 с, просроченные стуки и приглашения; раз в минуту — доступ
function sweep() {
    const now = deps.now();
    for (const room of [...rooms.values()]) {
        if (room.host.gone && now - room.host.gone > GRACE_MS) { close(room, 'host-left'); continue; }
        for (const m of [...room.members.values()]) if (m.gone && now - m.gone > GRACE_MS) dropMember(room, m, '');
        for (const [id, k] of room.knocks) {
            if (now - k.at <= KNOCK_TTL) continue;
            room.knocks.delete(id);
            toSocket(k.socket, 'tg:denied', { why: 'timeout' });
            toSocket(room.host.socket, 'tg:knock-gone', { room: room.id, knock: id });
        }
        for (const [who, until] of room.invited) if (until < now) room.invited.delete(who);
        if (room.turn && !room.turn.busy && now >= room.turn.next) renew(room);
    }
    for (const [sock, w] of wanted) if (now - w.at > WANT_TTL) { wanted.delete(sock); toSocket(sock, 'tg:denied', { why: 'no-host' }); }
    for (const [key, c] of counters) if (now - c.at > 60e3) counters.delete(key);
    if (now - (sweep.checked || 0) > RECHECK_MS) { sweep.checked = now; recheck().catch((e) => console.error('[Вместе]', e.message)); }
}

// Счётчик «не больше n за минуту» на ключ (сокет, человек)
const counters = new Map();
function tooMany(key, max) {
    const now = deps.now();
    const c = counters.get(key);
    if (!c || now - c.at > 60e3) { counters.set(key, { at: now, n: 1 }); return false; }
    c.n++;
    return c.n > max;
}

// Пустить человека в комнату по приглашению (routes/invites.js): только сокет хозяина комнаты и только того, кому игра открыта и кто
// хозяину не заблокирован (deps.people это уже учитывает). До until по номеру комнаты он входит без стука; убранный хозяином
// возвращается только так. Нет комнаты, не хозяин, нет доступа — null: снаружи это одно и то же «нет»
async function inviteInto(roomId, socketId, hostId, personId, until) {
    await deps.ready();
    const room = roomOfHost(roomId, socketId);
    if (!room || room.host.person !== hostId || personId === hostId) return null;
    if (!(await deps.people(room.game, hostId)).some((p) => p.id === personId)) return null;
    room.banned.delete(personId);
    // Вошедший однажды (Infinity) остаётся вошедшим: новое приглашение срок ему не сокращает
    if (room.invited.get(personId) !== Infinity) room.invited.set(personId, until);
    return { room: room.id, game: room.game };
}
// Приглашение отозвано: у позванного, который ещё не входил, права на вход нет
function uninvite(roomId, personId) {
    const room = rooms.get(roomId);
    if (room && room.invited.get(personId) !== Infinity) room.invited.delete(personId);
}

const roomOfHost = (id, socketId) => { const r = rooms.get(id); return r && r.host.socket === socketId ? r : null; };
const memberOf = (id, socketId) => {
    const r = rooms.get(id);
    if (!r) return {};
    for (const m of r.members.values()) if (m.socket === socketId) return { room: r, m };
    return {};
};

function attach(io, socket, person) {
    ioRef = io;
    if (!sweeper) { sweeper = setInterval(sweep, 5000); sweeper.unref?.(); }
    const userId = person.userId;
    const device = deviceOf(socket.handshake?.headers?.['user-agent'] || socket.request?.headers?.['user-agent'] || '');
    // Ошибка в обработчике не должна ронять сокет; ack — всегда функция: у гостя без ответа ничего не повиснет
    const on = (event, fn) => socket.on(event, (msg, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        Promise.resolve().then(() => fn(msg && typeof msg === 'object' ? msg : {}, reply)).catch((e) => {
            console.error('[Вместе]', event, e.message);
            reply({ error: 'failed' });
        });
    });
    const notFound = (ack) => ack({ error: 'not-found' });

    // ---- Хозяин ----
    // { game, room?, token? }: открыть комнату на эту игру. С room и token — та же комната после переподключения сокета
    on('tg:host', async (msg, ack) => {
        await deps.ready();
        const game = msg.game;
        if (typeof game !== 'string' || !isGameId(game) || !(await deps.may(userId, game))) return notFound(ack);
        const old = typeof msg.room === 'string' ? rooms.get(msg.room) : null;
        if (old && old.host.person === userId && old.game === game && sameText(old.host.token, msg.token)) {
            old.host.socket = socket.id;
            old.host.gone = 0;
            ack(hostView(old));
            return admitWanted(old);
        }
        // Новая комната — возможный запрос к Cloudflare; переподключение (ветка выше) не считаем
        if (tooMany(`host:${userId}`, MAX_NEW_ROOMS)) return ack({ error: 'slow' });
        const room = {
            id: rand(9), game, title: await deps.titleOf(game), code: '', codeAt: 0,
            host: { person: userId, socket: socket.id, token: rand(18), gone: 0 }, hostName: await deps.nameOf(userId),
            members: new Map(), knocks: new Map(), invited: new Map(), banned: new Set(), mode: 'together', holder: 'host', guestMenu: false, at: deps.now(),
        };
        // Вход выписываем до ответа: хозяин ждёт 8 с, Cloudflare — не дольше 4. Не вышло — комната открыта без посредника
        room.turn = await deps.turn(room.id);
        // Старые комнаты закрываем только здесь, после всех await: два быстрых tg:host с одного сокета (двойной клик, повтор после
        // таймаута) иначе оба прошли бы проверки и оставили две комнаты. Сокет, умерший за время ожидания, комнату уже не получает
        if (socket.disconnected) return notFound(ack);
        for (const r of [...rooms.values()]) if (r.host.socket === socket.id) close(r, 'replaced');
        setCode(room);
        rooms.set(room.id, room);
        ack(hostView(room));
        admitWanted(room);
    });
    // Новый код (прежний больше не годится)
    on('tg:code', (msg, ack) => {
        const room = roomOfHost(msg.room, socket.id);
        if (!room) return notFound(ack);
        setCode(room);
        ack({ code: room.code, codeUntil: room.codeAt + CODE_TTL });
    });
    // Кого позвать: свои устройства (другие сокеты этого человека, не в комнате) и люди, кому игра открыта
    on('tg:people', async (msg, ack) => {
        const room = roomOfHost(msg.room, socket.id);
        if (!room) return notFound(ack);
        const inRoom = new Set([...room.members.values()].map((m) => m.socket));
        const own = [];
        for (const id of io.sockets?.adapter?.rooms?.get(`user:${userId}`) || []) {
            if (id === socket.id || inRoom.has(id)) continue;
            const s = io.sockets.sockets.get(id);
            own.push({ device: deviceOf(s?.handshake?.headers?.['user-agent'] || '') });
        }
        const busy = new Set([...room.members.values()].map((m) => m.person));
        const people = await deps.people(room.game, userId);
        // online — человек сейчас в библиотеке и виден хозяину (routes/presence.js); приглашённость строка берёт из статусов приглашений
        const online = await Promise.all(people.map((p) => Promise.resolve(deps.online(userId, p.id)).catch(() => false)));
        ack({ own, people: people.map((p, i) => ({ ...p, here: busy.has(p.id), invited: (room.invited.get(p.id) || 0) > deps.now(), online: !!online[i] })) });
    });
    // { room, person: 'self' }: позвать свои другие устройства. Людей зовёт только routes/invites.js (inv:send → inviteInto): один путь
    // с честным статусом доставки, а старая страница с чужим person получает тот же «нет», что и на закрытую игру
    on('tg:invite', async (msg, ack) => {
        await deps.ready();
        const room = roomOfHost(msg.room, socket.id);
        if (!room || typeof msg.person !== 'string' || tooMany(`invite:${socket.id}`, 30)) return notFound(ack);
        // 'self' — свои устройства (панель хозяина своего номера не знает)
        if (msg.person !== 'self' && msg.person !== userId) return notFound(ack);
        io.to(`user:${userId}`).except(socket.id).emit('together-invite', { room: room.id, game: room.game, title: room.title, host: room.hostName, own: true, until: deps.now() + INVITE_TTL });
        ack({ ok: true });
    });
    // Стук по коду: пустить или нет
    on('tg:admit', async (msg, ack) => {
        const room = roomOfHost(msg.room, socket.id);
        const k = room?.knocks.get(msg.knock);
        if (!k) return notFound(ack);
        room.knocks.delete(msg.knock);
        if (!(await deps.may(k.userId, room.game))) { toSocket(k.socket, 'tg:denied', { why: 'not-found' }); return notFound(ack); }
        const m = admit(room, k.socket, k.userId, k.name, k.device);
        toSocket(k.socket, m ? 'tg:admitted' : 'tg:denied', m ? guestView(room, m) : { why: 'full' });
        ack(m ? { ok: true, peer: m.id } : { error: 'full' });
    });
    on('tg:deny', (msg, ack) => {
        const room = roomOfHost(msg.room, socket.id);
        const k = room?.knocks.get(msg.knock);
        if (!k) return notFound(ack);
        room.knocks.delete(msg.knock);
        toSocket(k.socket, 'tg:denied', { why: 'denied' });
        ack({ ok: true });
    });
    // { room, mode, holder, guestMenu }: как играем. Решает сама игра у хозяина (together-host.js), здесь — чтобы все видели
    on('tg:mode', (msg, ack) => {
        const room = roomOfHost(msg.room, socket.id);
        if (!room) return notFound(ack);
        const wasCoop = room.mode === 'coop';
        if (MODES.includes(msg.mode)) room.mode = msg.mode;
        // Из «Вдвоём» уходим к хозяину: иначе первый вошедший гость остался бы держателем «По очереди», а хозяин — без управления
        if (wasCoop && room.mode !== 'coop' && msg.holder === undefined) room.holder = 'host';
        else if (msg.holder === 'host' || room.members.has(msg.holder)) room.holder = msg.holder;
        if (typeof msg.guestMenu === 'boolean') room.guestMenu = msg.guestMenu;
        pickSecond(room);
        broadcast(room);
        ack(stateOf(room));
    });
    // Убрать гостя. Другого человека — со всеми его устройствами и стуками, и закрыть ему дорогу назад: код он ещё помнит, номер
    // комнаты знает, а «свой» (admit) вошёл бы снова без стука. Вернуть его может только новое приглашение хозяина. Своё второе
    // устройство — просто отключить
    on('tg:kick', (msg, ack) => {
        const room = roomOfHost(msg.room, socket.id);
        const m = room?.members.get(msg.peer);
        if (!m) return notFound(ack);
        if (m.same) { dropMember(room, m, 'kicked'); return ack({ ok: true }); }
        room.invited.delete(m.person);
        room.banned.add(m.person);
        for (const [id, k] of room.knocks) {
            if (k.userId !== m.person) continue;
            room.knocks.delete(id);
            toSocket(k.socket, 'tg:denied', { why: 'denied' });
            toSocket(room.host.socket, 'tg:knock-gone', { room: room.id, knock: id });
        }
        for (const x of [...room.members.values()]) if (x.person === m.person) dropMember(room, x, 'kicked');
        ack({ ok: true });
    });
    on('tg:end', (msg, ack) => {
        const room = roomOfHost(msg.room, socket.id);
        if (room) close(room, 'ended');
        ack({ ok: true });
    });

    // ---- Гость ----
    // { code } | { room } | { own: игра }. Ответ: { room, member, … } — вошёл; { wait: 'knock' } — ждёт хозяина;
    // { wait: 'host' } — своё устройство, комната вот-вот откроется; { error: 'not-found' | 'full' }
    on('tg:join', async (msg, ack) => {
        await deps.ready();
        const name = await deps.nameOf(userId);
        let room = null;
        if (typeof msg.code === 'string') {
            if (tooMany(`code:${userId}`, MAX_CODE_TRIES)) return ack({ error: 'slow' });
            room = rooms.get(byCode.get(cleanCode(msg.code)));
            if (room && deps.now() - room.codeAt > CODE_TTL) room = null;
        } else if (typeof msg.room === 'string') {
            room = rooms.get(msg.room);
            // По номеру комнаты — только позванный и сам хозяин (своё устройство)
            if (room && room.host.person !== userId && !((room.invited.get(userId) || 0) > deps.now())) room = null;
        } else if (typeof msg.own === 'string' && isGameId(msg.own)) {
            room = [...rooms.values()].find((r) => r.host.person === userId && r.game === msg.own && !r.host.gone && r.host.socket !== socket.id) || null;
            if (!room) {
                if (!(await deps.may(userId, msg.own))) return notFound(ack);
                // Комнаты ещё нет: вкладка с игрой на другом устройстве откроет её сама (GameFrame, together-wanted)
                wanted.set(socket.id, { userId, game: msg.own, device, at: deps.now() });
                io.to(`user:${userId}`).except(socket.id).emit('together-wanted', { game: msg.own });
                return ack({ wait: 'host' });
            }
        }
        // Убранный хозяином и заблокированный (в любую сторону) — как неверный код: и стучаться некуда. Своё устройство — тот же человек,
        // он себе не заблокирован
        if (!room || room.host.socket === socket.id || room.banned.has(userId) || deps.blocked(room.host.person, userId) || !(await deps.may(userId, room.game))) return notFound(ack);
        // Без стука — только тот, кого комната нашла по номеру (позванный, проверен выше). Код — всегда стук, даже если в том же
        // сообщении приписан room: иначе знающий код входил бы мимо хозяина
        const byRoom = typeof msg.code !== 'string' && typeof msg.room === 'string';
        const pass = room.host.person === userId || byRoom || room.invited.get(userId) === Infinity;
        if (!pass) {
            if (room.members.size >= MAX_GUESTS) return ack({ error: 'full' });
            for (const [id, k] of room.knocks) if (k.socket === socket.id) return ack({ wait: 'knock', knock: id });
            const id = rand(9);
            room.knocks.set(id, { socket: socket.id, userId, name, device, at: deps.now() });
            toSocket(room.host.socket, 'tg:knock', { room: room.id, knock: id, name, device });
            return ack({ wait: 'knock', knock: id });
        }
        const m = admit(room, socket.id, userId, name, device);
        ack(m ? guestView(room, m) : { error: 'full' });
    });
    // { room, member, token }: сокет гостя переподключился — тот же участник, поток не трогаем
    on('tg:rejoin', async (msg, ack) => {
        const room = rooms.get(msg.room);
        const m = room?.members.get(msg.member);
        if (!m || m.person !== userId || !sameText(m.token, msg.token) || !(await deps.may(userId, room.game))) return notFound(ack);
        m.socket = socket.id;
        m.gone = 0;
        ack(guestView(room, m));
    });
    // Картинка не идёт («Подключиться снова»): хозяин заводит связь с этим гостем заново
    on('tg:again', (msg, ack) => {
        const { room, m } = memberOf(msg.room, socket.id);
        if (!m || tooMany(`again:${m.id}`, 6)) return notFound(ack);
        toSocket(room.host.socket, 'tg:peer', { room: room.id, peer: m.id, name: m.name, device: m.device, same: m.same });
        ack({ ok: true });
    });
    // «Попросить управление» — хозяину плашка; не чаще раза в 5 секунд
    on('tg:ask', (msg, ack) => {
        const { room, m } = memberOf(msg.room, socket.id);
        if (!m || deps.now() - (m.asked || 0) < 5000) return notFound(ack);
        m.asked = deps.now();
        toSocket(room.host.socket, 'tg:ask', { room: room.id, peer: m.id, name: m.name });
        ack({ ok: true });
    });
    on('tg:leave', (msg, ack) => {
        const { room, m } = memberOf(msg.room, socket.id);
        if (m) dropMember(room, m, '');
        // Ушёл, пока стучался: номера комнаты он ещё не знает — ищем его стук везде
        for (const r of rooms.values()) {
            for (const [id, k] of r.knocks) if (k.socket === socket.id) { r.knocks.delete(id); toSocket(r.host.socket, 'tg:knock-gone', { room: r.id, knock: id }); }
        }
        wanted.delete(socket.id);
        ack({ ok: true });
    });

    // ---- Знакомство: хозяин ↔ участник одной комнаты, в точный сокет ----
    on('tg:signal', (msg) => {
        const room = rooms.get(msg.room);
        if (!room || tooMany(`signal:${socket.id}`, MAX_SIGNALS)) return;
        let size = 0;
        try { size = JSON.stringify(msg.data ?? null).length; } catch { return; }
        if (size > MAX_SIGNAL) return;
        if (room.host.socket === socket.id) {
            const m = room.members.get(msg.to);
            if (m && !m.gone) toSocket(m.socket, 'tg:signal', { room: room.id, from: 'host', data: msg.data });
            return;
        }
        for (const m of room.members.values()) {
            if (m.socket === socket.id && !room.host.gone) return toSocket(room.host.socket, 'tg:signal', { room: room.id, from: m.id, data: msg.data });
        }
    });

    // Сокет пропал. Сервер разорвал его сам (выход, сброс пароля, закрытый вход) — сразу; сеть — ждём переподключения
    socket.on('disconnect', (reason) => {
        const forced = reason === 'server namespace disconnect' || reason === 'server shutting down';
        const now = deps.now();
        wanted.delete(socket.id);
        for (const room of [...rooms.values()]) {
            if (room.host.socket === socket.id) {
                if (forced) close(room, 'host-left'); else room.host.gone = now;
                continue;
            }
            for (const m of [...room.members.values()]) if (m.socket === socket.id) { if (forced) dropMember(room, m, ''); else m.gone = now; }
            for (const [id, k] of room.knocks) if (k.socket === socket.id) { room.knocks.delete(id); toSocket(room.host.socket, 'tg:knock-gone', { room: room.id, knock: id }); }
        }
        counters.delete(`signal:${socket.id}`);
        counters.delete(`invite:${socket.id}`);
    });
}

module.exports = { attach, recheck, reblock, renamed, sweep, inviteInto, uninvite, relayChanged, deps, rooms, byCode, wanted, counters, deviceOf, ABC, CODE_LEN, CODE_TTL, GRACE_MS, MAX_SIGNAL, MAX_SIGNALS, MAX_GUESTS };
