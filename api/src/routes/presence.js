const others = require('../services/others.js');
const gameAccess = require('../services/gameAccess.js');
const sessions = require('../utils/sessions.js');

// «Сейчас здесь»: кто из людей библиотеки открыл её прямо сейчас. Список видит тот, кого видно самого, — иначе с «Меня видно» выключенным
// можно было бы просто смотреть на других.
//
// Правила:
// - ничего не пишется на диск и не копится: одна запись в памяти на сокет (кто, пропал ли по сети). Закрыл вкладку, отключился,
//   выключил призраков — записи нет. «Был недавно» нигде не хранится;
// - «здесь» говорит страница: pr:here {on:true}, пока вкладка видна и в последние 10 минут были нажатия (в игре — по сообщению
//   rpg:active). Сервер времени бездействия сам не считает и сокет «подключён» за «здесь» не принимает: ноутбук, забытый открытым на
//   всю ночь, иначе числился бы здесь и подтверждал бы приглашения как «показано»;
// - в списке только видимые тому, кто смотрит (services/others.js: «Меня видно» и блокировка в обе стороны), себя и свои другие
//   устройства в списке нет; считаются люди, а не сокеты. Тот, у кого «Меня видно» выключено, не регистрируется ('off') и списка не
//   получает — а выключивший позже из «здесь» убирается;
// - название игры у человека — только если он сам включил «Показывать, во что играю», игра не скрыта им и открыта смотрящему, а у
//   смотрящего эта игра не скрыта (скрывший игру чужих в ней не видит). Игра берётся из ghosts.present — самая свежая у человека.
//   Без названия у строки нет ни «играет», ни «занят»: иначе счёт «N играют» назвал бы игру, когда в сети двое;
// - список уходит каждому, не чаще раза в секунду и только если его JSON изменился. Первый всегда приходит сразу в ответ;
// - пропавший по сети остаётся в списках ещё GRACE_MS (не мигаем), сервер разорвал сокет сам — убираем сразу;
// - частота и размер: не больше 20 pr:here в минуту с сокета, сообщение до 512 байт. Входы одного сокета идут по очереди, закрытый
//   за время проверок сокет не регистрируется.
//
// События игрока: pr:here {on} → {ok} | {error:'off'|'slow'|'bad'}. Сервер → игрок: pr:list {people: [{id, name, game?}]}.
const here = new Map();           // id сокета → { socket, person, gone, last }

const GRACE_MS = 10e3;            // сокет пропал: ждём переподключения socket.io, потом убираем
const PUSH_MS = 1e3;              // список уходит не чаще раза в секунду
const SWEEP_MS = 5e3;
const MAX_HERE = 20;              // строк в списке
const MAX_MSG = 512;
const MAX_ON = 20;                // pr:here в минуту с сокета

const deps = {
    now: () => Date.now(),
    may: (userId, game) => gameAccess.may({ id: userId, isOwner: userId === sessions.OWNER }, game).catch(() => false),
    // Кто кого видит и как зовут: services/others.js (чтение синхронно после ready())
    privacy: others,
    // У кого сейчас открыта игра (routes/ghosts.js): ленивое чтение — модули не требуют друг друга при загрузке
    present: () => require('./ghosts.js').present,
};

let ioRef = null;
let timer = null;
let pushTimer = null;
let pushing = false;

const counters = new Map();       // ключ → { at, n }
function tooMany(key, max, ms) {
    const now = deps.now();
    const c = counters.get(key);
    if (!c || now - c.at > ms) { counters.set(key, { at: now, n: 1 }); return false; }
    c.n++;
    return c.n > max;
}
const toSocket = (id, event, data) => { if (id) ioRef?.to(id).emit(event, data); };

// Список для одного смотрящего. memo — на одну рассылку: имя и доступ к игре у одного человека спрашиваем один раз
async function listFor(w, memo) {
    const p = deps.privacy;
    const persons = new Set();
    for (const h of here.values()) if (h.person !== w.person) persons.add(h.person);
    const rows = [];
    for (const person of persons) {
        if (!p.visibleTo(w.person, person)) continue;
        const row = { id: person, name: await p.displayName(person) };
        if (p.pref(person, 'show_game')) {
            // Самая свежая открытая игра человека; пропавшие по сети не считаются
            let g = null;
            for (const x of deps.present().values()) if (x.person === person && !x.gone && (!g || (x.at || 0) > (g.at || 0))) g = x;
            if (g && p.liveIn(person, g.game) && p.liveIn(w.person, g.game)) {
                const key = `${w.person}|${g.game}`;
                if (!memo.has(key)) memo.set(key, deps.may(w.person, g.game));
                if (await memo.get(key)) row.game = g.game;
            }
        }
        rows.push(row);
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_HERE);
}

// only — один смотрящий (только что вошёл): очередь общей рассылки не трогаем
async function push(only) {
    if (!only) pushing = true;
    try {
        await deps.privacy.ready();
        const memo = new Map();
        for (const w of [...(only ? [only] : here.values())]) {
            if (w.gone || here.get(w.socket) !== w) continue;
            // Выключил «Меня видно» уже после входа: из «здесь» уходит, список ему пустой
            if (!deps.privacy.liveIn(w.person)) { here.delete(w.socket); toSocket(w.socket, 'pr:list', { people: [] }); continue; }
            const people = await listFor(w, memo);
            const text = JSON.stringify(people);
            if (!only && text === w.last) continue;
            w.last = text;
            if (here.get(w.socket) === w) toSocket(w.socket, 'pr:list', { people });
        }
    } finally {
        if (!only) {
            const again = pushing === 'again';
            pushing = false;
            if (again) wantPush();
        }
        idle();
    }
}
function wantPush() {
    if (pushTimer || pushing) { if (pushing) pushing = 'again'; return; }
    pushTimer = setTimeout(() => { pushTimer = null; push().catch((e) => console.error('[Сейчас здесь]', e.message)); }, PUSH_MS);
    pushTimer.unref?.();
}
// Тестам: рассылка, отложенная прошлым тестом, не должна прийти в следующий
const stopPush = () => { clearTimeout(pushTimer); pushTimer = null; };

// Раз в 5 с, пока кто-то здесь: пропавшие дольше GRACE_MS уходят, старые счётчики убираются
function sweep() {
    const now = deps.now();
    let removed = false;
    for (const h of [...here.values()]) if (h.gone && now - h.gone > GRACE_MS) { here.delete(h.socket); removed = true; }
    for (const [k, c] of counters) if (now - c.at > 60e3) counters.delete(k);
    if (removed) wantPush();
    idle();
}
function startTimer() {
    if (timer) return;
    timer = setInterval(sweep, SWEEP_MS);
    timer.unref?.();
}
function stopTimer() {
    if (timer) clearInterval(timer);
    timer = null;
}
const idle = () => { if (!here.size) stopTimer(); };

// Человек здесь сейчас: есть сокет, по которому страница сказала «здесь» и который не пропал по сети. Сырое «онлайн», без блокировок:
// им решают, ждать ли подтверждения «показано», а не что показать другому
const online = (person) => [...here.values()].some((h) => h.person === person && !h.gone);

// Видит ли смотрящий этого человека здесь: оба здесь, смотрящий сам виден (взаимность), блокировки нет. Строки «Позвать» и tg:people
async function isHere(viewer, person) {
    try { await deps.privacy.ready(); } catch { return false; }
    if (!online(viewer) || !online(person)) return false;
    return deps.privacy.liveIn(viewer) && deps.privacy.visibleTo(viewer, person);
}

function attach(io, socket, person) {
    ioRef = io;
    const userId = person.userId;
    // Ошибка в обработчике не роняет сокет; ack — всегда функция
    const on = (event, fn) => socket.on(event, (msg, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        let size = 0;
        try { size = JSON.stringify(msg ?? null).length; } catch { return reply({ error: 'bad' }); }
        if (size > MAX_MSG) return reply({ error: 'bad' });
        Promise.resolve().then(() => fn(msg && typeof msg === 'object' ? msg : {}, reply)).catch((e) => {
            console.error('[Сейчас здесь]', event, e.message);
            reply({ error: 'failed' });
        });
    });
    // Входы одного сокета — по очереди: «вкл» и тут же «выкл» не должны разойтись и оставить запись
    let chain = Promise.resolve();
    let closed = false;
    const inOrder = (fn) => (msg, ack) => {
        chain = chain.then(() => fn(msg, ack)).catch((e) => { console.error('[Сейчас здесь]', e.message); ack({ error: 'failed' }); });
        return chain;
    };

    // { on }: я здесь / меня здесь больше нет. Ответ { ok } или { error: 'off' | 'slow' | 'bad' }; список придёт событием pr:list
    on('pr:here', inOrder(async (msg, ack) => {
        if (typeof msg.on !== 'boolean') return ack({ error: 'bad' });
        if (msg.on === false) {
            if (here.delete(socket.id)) { wantPush(); idle(); }
            toSocket(socket.id, 'pr:list', { people: [] });
            return ack({ ok: true });
        }
        if (tooMany(`here:${socket.id}`, MAX_ON, 60e3)) return ack({ error: 'slow' });
        await deps.privacy.ready();
        if (closed || socket.disconnected) return ack({ error: 'off' });
        // «Меня видно» выключено: не здесь и списка не получает — смотреть, оставаясь скрытым, нечестно
        if (!deps.privacy.liveIn(userId)) { here.delete(socket.id); return ack({ error: 'off' }); }
        const h = { socket: socket.id, person: userId, gone: 0, last: '' };
        here.set(socket.id, h);
        startTimer();
        wantPush();
        await push(h);
        ack({ ok: true });
    }));

    // Сокет пропал. Сервер разорвал его сам (выход, сброс пароля, закрытый вход) — убираем сразу; сеть — ждём переподключения
    socket.on('disconnect', (reason) => {
        closed = true;
        counters.delete(`here:${socket.id}`);
        const h = here.get(socket.id);
        if (!h) return;
        if (reason === 'server namespace disconnect' || reason === 'server shutting down') { here.delete(socket.id); wantPush(); idle(); } else h.gone = deps.now();
    });
}

module.exports = { attach, here, deps, counters, isHere, online, wantPush, pushNow: () => push(), sweep, stopPush, stopTimer, timerActive: () => !!timer, GRACE_MS, PUSH_MS, MAX_HERE, MAX_MSG, MAX_ON };
