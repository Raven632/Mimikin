const crypto = require('crypto');
const gameAccess = require('../services/gameAccess.js');
const sessions = require('../utils/sessions.js');
const { isGameId } = require('./play.js');
const others = require('../services/others.js');

// «Призраки»: каждый играет в своей копии игры, со своими сейвами, но на одной карте видит других людей библиотеки как
// полупрозрачных героев с ником. Сервер только пересылает, где кто стоит, — сам игрок ничего чужого в игру не получает.
//
// Правила:
// - ничего не пишется на диск и не копится: у участника одна запись в памяти (карта, клетка, направление, спрайт). Ушёл,
//   отключился, пропал доступ — записи нет. Журналов позиций нет, экрана «кто где» тоже нет: «кто в этой игре» говорит только «та же карта / другая карта / не на карте», без названий и клеток;
// - вход только по куке библиотеки (сокет) и только с `on: true`: кто призраков не включил, в комнату не попадает и никому не виден.
//   Включают на устройстве (Настройки → «В игре») и для всего аккаунта (Настройки → «Для других»), поэтому «выключено» значит «сервер
//   о тебе не знает»;
// - кто кого видит решает services/others.js: подпись — имя для других (логин не уходит никому; пока имени нет — «#N»); аккаунт выключен
//   или игра скрыта («Скрыть игру от других») — gh:join, gh:open и gh:watch отвечают 'hidden', а у уже вошедшего приходит gh:end
//   {why:'hidden'}; блокировка взаимная: sees() молчит в обе стороны, открытые предложения отменяются, уже идущие кончаются как обычно;
// - только тем, кому игра открыта (gameAccess.may); нет доступа — тот же ответ, что у несуществующей игры. Проверяем снова
//   раз в минуту и когда владелец поменял доступ (recheck);
// - комната — игра + отпечаток карты, который считает игра (версия сборки, номер карты, размер, набор тайлов): другая версия
//   игры или другая карта — другая комната, и призрак не ходит по чужим стенам. Сервер отпечаток не разбирает, только сверяет;
// - частота и размер: не больше 15 состояний в секунду с сокета (запас над 10/с, с которыми шлёт игра), не больше 20 входов в минуту
//   с сокета и 60 с человека, сообщение до 512 байт. Лишнее молча отбрасывается, но последнее отброшенное состояние помнится и
//   применяется на следующем тике — иначе призрак встал бы на клетку раньше. Состояние уходит остальным в комнате сразу, а не пачкой
//   на тике: игра шлёт раз в 100–120 мс по своим кадрам, и общий тик раз в 100 мс бился с этим ритмом (пустые тики, точки через
//   200 мс — призрак у других шёл рывками). Тик раз в 100 мс рассылает только отложенное сверх частоты; таймер живёт, только пока
//   в комнатах кто-то есть;
// - входы одного сокета идут по очереди (входящий вызов ждёт предыдущего), а закрытый за время проверок сокет в комнату не попадает;
// - свои другие устройства не показываются, если человек не попросил (mine) — иначе со второй вкладки в той же игре видишь себя.
//
// - эмоции: игрок показывает над героем один из десяти шаров игры (gh:emote, номер целым от 1 до 10). Сервер ничего не хранит: номер
//   уходит тем, кто в той же комнате и видит этого человека. Не чаще раза в 2 с с сокета, лишнее и неверное молча отбрасывается;
//   на состояние игры шар не влияет — это только картинка над призраком. Так же и фразы (gh:emote {p}, номер 1–10): сервер
//   пересылает только номер, текст каждый читает на своём языке; лимит с шарами общий (одно сообщение в 2 с на сокет).
// - статус над героем (поле a) — целое 0–5; сервер проверяет только пределы и не знает, что значат коды, а видят его лишь те, кто в той же комнате.
//
// - передача предмета: один человек предлагает другому в той же комнате (рядом, до TRADE.RANGE клеток) предмет, оружие или броню
//   (gh:offer: вид k, номер id в базе игры, число n до 99). Предмет в игре меняют сами игры — сервер только ведёт сделку, и она
//   идёт по шагам, чтобы ничего не размножилось и не пропало: получатель согласился → сервер просит ИГРУ ДАРИТЕЛЯ убрать предмет
//   (gh:take, игра сверяет, что он у неё ещё есть) → только после её «убрано» просит игру получателя добавить (gh:give) → «добавлено» —
//   готово. Не нашлось у дарителя — отмена у обоих. Получатель пропал или не смог принять после того, как даритель уже отдал, —
//   даритель получает результат не «done», и его игра возвращает предмет (так же получатель убирает уже добавленное, если сделка
//   не завершилась). Предложение держится в памяти: одно открытое на дарителя, одно входящее на получателя, 30 с на ответ, по 8 с на
//   каждый шаг, не больше 10 предложений в минуту с человека. Ответить получателю может только его сокет; чужое и неизвестное —
//   одинаково «нет». Закрытые сделки помнятся 2 мин, чтобы игра, потерявшая ответ (сеть), могла спросить, чем кончилось (gh:check).
//   Предметы одинаковы по (вид, номер) только в одной версии игры — комната это уже гарантирует; названия каждый берёт из своих данных
//
// - «Сейчас играют»: у игры в библиотеке видно, сколько людей держат её открытой (gh:open — окно игры открыто, призраки включены; это
//   не комната карты: титульный экран и меню тоже считаются). Считаются люди, а не устройства; себя не считаем, кроме режима mine
//   (там свои другие устройства — как в призраках). У кого призраки выключены или игра скрыта (H), тот не считается: он выбрал быть
//   невидимым. Счёт приходит только тем, кто подписан (gh:watch — и сам включил призраков), и только по играм, которые им открыты.
//   Раз в секунду не чаще и только если что-то изменилось. Как и комнаты — только в памяти, ничего на диск.
//
// - «Люди в этой игре» (gh:roster): тому, у кого игра открыта, раз в секунду и только при изменении уходит список людей, у кого она тоже
//   открыта: [ключ, имя, где, id]. «Где» — 'h' та же комната, 'm' другая карта, 't' не на карте; ни карт, ни клеток, ни статуса в списке нет.
//   Ключ — хэш человека с солью на процесс: по нему можно заблокировать (gh:block), но он не id и не переживает перезапуск.
//
// События игрока: gh:join, gh:st, gh:leave, gh:emote, gh:offer, gh:cancel, gh:answer, gh:taken, gh:given, gh:check, gh:open, gh:close, gh:watch, gh:block.
// Сервер → игрок: gh:peer, gh:gone, gh:moves, gh:emote, gh:offered, gh:take, gh:give, gh:result, gh:playing, gh:roster, gh:end.
const members = new Map();        // id сокета → участник (см. join)
const byRoom = new Map();         // ключ комнаты → Set участников
const present = new Map();        // id сокета → { socket, person, game, gone }: у кого сейчас открыта игра (см. «Сейчас играют»)
const watchers = new Map();       // id сокета → { socket, person, mine, last }: кому слать счёт «играют»
const offers = new Map();         // номер предложения → { id, giver, to, k, item, n, state: 'open' | 'taking' | 'giving', timer }
const finished = new Map();       // номер → { giver, to, r, at }: чем кончилось (ответ на gh:check)

const GRACE_MS = 10e3;            // сокет пропал: ждём переподключения socket.io, потом убираем
const RECHECK_MS = 60e3;
const MAX_MSG = 512;
const MAX_ST = 15;                // состояний в секунду с одного сокета
const MAX_JOINS = 20;             // входов в минуту с сокета
const MAX_JOINS_USER = 60;        // и с человека: несколько вкладок вместе
const MAX_OPENS = 30;             // gh:open в минуту с сокета (переподключения и переключение призраков)
const MAX_WATCH = 20;             // gh:watch в минуту с сокета
const PLAYING_MS = 1e3;           // счёт «играют» уходит не чаще раза в секунду
const MAX_NAME = 40;
const EMOTE_MS = 2e3;             // эмоция — не чаще раза в 2 с с сокета
const BALLOONS = 10;              // шаров в листе Balloon.png игры: номера 1–10
const PHRASES = 10;               // фраз: номера 1–10; список и тексты — в игре (rpg-fixes.js), номера только добавляются
const STATUS_MAX = 5;             // 0 свободен, 1 занят, 2 бой, 3 сцена, 4 меню, 5 нет на месте
const MAX_BLOCKS = 10;            // gh:block в минуту с человека
const RANK = { h: 0, m: 1, t: 2 };
const SALT = crypto.randomBytes(12).toString('base64url');   // на процесс: ключ — не id человека
const TICK_MS = 100;
// Время и пределы передачи; объект выставлен наружу, чтобы тесты не ждали по-настоящему
const TRADE = { OPEN_MS: 30e3, STEP_MS: 8e3, KEEP_MS: 120e3, MAX_PER_MIN: 10, MAX_N: 99, RANGE: 4.5 };  // RANGE: 3 клетки + запас на шаг, пока шло предложение
const KINDS = ['i', 'w', 'a'];    // предметы, оружие, броня

const deps = {
    now: () => Date.now(),
    may: (userId, game) => gameAccess.may({ id: userId, isOwner: userId === sessions.OWNER }, game).catch(() => false),
    // Список «Сейчас здесь» (routes/presence.js) берёт название игры отсюда: любое изменение present должно дойти до него; server.js подставляет
    onPresent: () => {},
    // Подпись для других — имя для других, а не логин (services/others.js)
    nameOf: (userId) => others.displayName(userId),
    // Кто кого видит: тесты подставляют свой; настоящий читает только память и ждёт ready() один раз на вход
    privacy: others,
};

let ioRef = null;
let timer = null;
const rand = (n) => crypto.randomBytes(n).toString('base64url');
const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n * 100) / 100 : null; };
// Файл персонажа: имя без пути; пустое — «спрайта нет», призрака тогда не рисуют
const spriteOf = (c) => (typeof c === 'string' && c.length <= 64 && !/[\\/]|\.\./.test(c) ? c : null);
// Ник: без управляющих символов и переводов строк, не длиннее MAX_NAME знаков
const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').trim().slice(0, MAX_NAME);
const looks = (m) => ({ c: m.c, i: m.i });
const keyOf = (game, fp) => `${game}|${fp}`;
const keyOfPerson = (person) => crypto.createHash('sha256').update(`${SALT}|${person}`).digest('base64url').slice(0, 12);

// Что видит другой о человеке. Номер — случайный на вход, не id человека
const viewOf = (m) => ({ id: m.id, name: m.name, x: m.x, y: m.y, d: m.d, m: m.m, a: m.a, ...looks(m) });
const sees = (to, m) => to !== m && (to.mine || to.person !== m.person) && !deps.privacy.blocked(to.person, m.person);

const toSocket = (id, event, data) => { if (id) ioRef?.to(id).emit(event, data); };

// Убрать участника из комнаты: остальным — «ушёл»
function drop(m) {
    ended(m);
    if (members.get(m.socket) === m) members.delete(m.socket);
    const set = byRoom.get(m.key);
    if (set) {
        set.delete(m);
        if (!set.size) byRoom.delete(m.key);
        for (const o of set) if (sees(o, m)) toSocket(o.socket, 'gh:gone', { id: m.id });
    }
    wantPush();
    idle();
}
// Таймер нужен, пока в комнатах или среди «играют» кто-то есть: пустой сервер ничего не крутит
const idle = () => { if (!members.size && !byRoom.size && !present.size) stopTimer(); };

// ---- Передача предметов ----
const alive = (m) => members.get(m.socket) === m && !m.gone;
const giverOffer = (m) => [...offers.values()].find((o) => o.giver === m);
const takerOffer = (m) => [...offers.values()].find((o) => o.to === m);

// Сделка кончена: обоим — чем (r: done | declined | expired | lacks | full | gone | cancel). Игры сами решают, что вернуть
function finish(o, r) {
    if (!offers.delete(o.id)) return;
    clearTimeout(o.timer);
    finished.set(o.id, { giver: o.giver.person, to: o.to.person, r, at: deps.now() });
    toSocket(o.giver.socket, 'gh:result', { offerId: o.id, r, name: o.to.name, k: o.k, id: o.item, n: o.n });
    toSocket(o.to.socket, 'gh:result', { offerId: o.id, r, name: o.giver.name, k: o.k, id: o.item, n: o.n });
}
function arm(o, ms, r) {
    clearTimeout(o.timer);
    o.timer = setTimeout(() => finish(o, r), ms);
    o.timer.unref?.();
}
// Участник ушёл (карта, выход, обрыв, потеря доступа). Даритель ушёл, когда предмет уже убран, — получатель всё равно получит: убрано
// уже, и его игра ждёт ответа сервера
function ended(m) {
    for (const o of [...offers.values()]) {
        if (o.giver !== m && o.to !== m) continue;
        if (o.state === 'giving' && o.giver === m) continue;
        finish(o, o.to === m && o.state !== 'open' ? 'gone' : 'cancel');
    }
}
// Игра спрашивает, чем кончилась сделка (потеряла ответ) или шлёт «убрано/добавлено» по уже закрытой: не «done» — вернуть. Чужим молчим
function report(socket, userId, offerId) {
    if (typeof offerId !== 'string' || offers.has(offerId)) return;
    const f = finished.get(offerId);
    if (f && f.giver !== userId && f.to !== userId) return;
    toSocket(socket.id, 'gh:result', { offerId, r: f ? f.r : 'cancel' });
}

function startTimer() {
    if (timer) return;
    timer = setInterval(() => { flush(); sweep(); }, TICK_MS);
    timer.unref?.();
}
function stopTimer() {
    if (timer) clearInterval(timer);
    timer = null;
}

// Принять состояние. Спрайт сменился — остальным заново «пришёл» (рядом с ником ему нужен новый вид), остальное — в gh:moves
function applyState(m, s) {
    const looked = s.c !== m.c || s.i !== m.i;
    Object.assign(m, s, { dirty: true });
    if (looked) for (const o of byRoom.get(m.key) || []) if (sees(o, m)) toSocket(o.socket, 'gh:peer', viewOf(m));
}

// Новое состояние — остальным в комнате сразу (см. «Правила»: тик бился с ритмом игры)
function sendNow(m) {
    m.dirty = false;
    const l = [[m.id, m.x, m.y, m.d, m.m, m.a]];
    for (const o of byRoom.get(m.key) || []) if (sees(o, m)) toSocket(o.socket, 'gh:moves', { l });
}

// Раз в 100 мс: отложенные сверх частоты — одной пачкой на комнату. Получатель пропускает свой номер и тех, кого не знает
function flush() {
    for (const set of byRoom.values()) for (const m of set) if (m.pending) { const s = m.pending; m.pending = null; applyState(m, s); }
    for (const set of byRoom.values()) {
        const rows = [...set].filter((m) => m.dirty);
        if (!rows.length) continue;
        for (const m of rows) m.dirty = false;
        const list = rows.map((m) => [m.id, m.x, m.y, m.d, m.m, m.a]);
        for (const to of set) {
            const mine = list.filter((r, i) => sees(to, rows[i]));
            if (mine.length) toSocket(to.socket, 'gh:moves', { l: mine });
        }
    }
}

// Доступ сверяем снова: пропал — человека из комнаты и ему «access»
async function recheck(userId) {
    if (!members.size && !present.size && !watchers.size) return;
    await deps.privacy.ready();
    for (const m of [...members.values()]) {
        if (userId && m.person !== userId) continue;
        if (!(await deps.may(m.person, m.game))) {
            drop(m);
            toSocket(m.socket, 'gh:end', { why: 'access' });
        } else if (!deps.privacy.liveIn(m.person, m.game)) {
            // Выключил «Меня видно другим» или скрыл эту игру: из комнаты уходит, слой на его странице гаснет
            drop(m);
            toSocket(m.socket, 'gh:end', { why: 'hidden' });
        }
    }
    for (const p of [...present.values()]) {
        if (userId && p.person !== userId) continue;
        if (!(await deps.may(p.person, p.game)) || !deps.privacy.liveIn(p.person, p.game)) forget(p);
    }
    for (const w of [...watchers.values()]) {
        if ((!userId || w.person === userId) && !deps.privacy.liveIn(w.person)) watchers.delete(w.socket);
    }
    // Доступ поменялся и у смотрящего: закрытая ему игра должна уйти из его счёта, даже если сам он ни во что не играл
    if (present.size) wantPush();
}

// Блокировку поставили или сняли (services/others.js): обе стороны заново решают, кого видят. Уже открытые предложения между ними
// отменяются, а те, что идут (taking/giving), кончаются как обычно — иначе предмет мог бы пропасть посреди передачи
function reblock(a, b) {
    if (a === b) return;
    for (const set of byRoom.values()) {
        for (const x of set) {
            for (const y of set) {
                if (x.person !== a || y.person !== b) continue;
                for (const [p, q] of [[x, y], [y, x]]) toSocket(p.socket, sees(p, q) ? 'gh:peer' : 'gh:gone', sees(p, q) ? viewOf(q) : { id: q.id });
            }
        }
    }
    if (deps.privacy.blocked(a, b)) {
        for (const o of [...offers.values()]) {
            const pair = (o.giver.person === a && o.to.person === b) || (o.giver.person === b && o.to.person === a);
            if (pair && o.state === 'open') finish(o, 'cancel');
        }
    }
    wantPush();
}

// Имя для других сменилось: подпись у тех, кто видит этого человека, обновляется
function renamed(person, name) {
    for (const m of members.values()) {
        if (m.person !== person) continue;
        m.name = cleanName(name);
        for (const o of byRoom.get(m.key) || []) if (sees(o, m)) toSocket(o.socket, 'gh:peer', viewOf(m));
    }
    // Имя в списке «людей в игре» — тоже у тех, кто ещё не вошёл в комнату
    for (const p of present.values()) if (p.person === person) p.name = cleanName(name);
    wantPush();
}

// Что изменилось в «Для других»: ничего не копим, только пересчитываем, кто кого видит
function onPrivacy(e) {
    const log = (err) => console.error('[Призраки]', err.message);
    if (e.kind === 'name') renamed(e.person, e.name);
    else if (e.kind === 'visible' || e.kind === 'hidden') recheck(e.person).catch(log);
    else if (e.kind === 'block') reblock(e.person, e.other);
    else if (e.kind === 'all') {
        recheck().catch(log);
        const persons = [...new Set([...members.values()].map((m) => m.person))];
        for (const a of persons) for (const b of persons) if (a < b) reblock(a, b);
    }
}
others.events.on('changed', onPrivacy);

// ---- «Сейчас играют» ----
function forget(p) {
    if (present.get(p.socket) === p) present.delete(p.socket);
    wantPush();
    idle();
}
let pushTimer = null;
let pushing = false;
function wantPush() {
    deps.onPresent();
    if (pushTimer || pushing) { if (pushing) pushing = 'again'; return; }
    pushTimer = setTimeout(() => { pushTimer = null; push().catch((e) => console.error('[Призраки]', e.message)); }, PLAYING_MS);
    pushTimer.unref?.();
}
// Тестам: рассылка, отложенная прошлым тестом, не должна прийти в следующий
const stopPush = () => { clearTimeout(pushTimer); pushTimer = null; };
// Счёт для одного смотрящего: люди (не устройства) по играм, которые ему открыты. Себя не считаем, кроме mine — тогда свои другие устройства
async function countFor(w, access) {
    const people = new Map();
    for (const p of present.values()) {
        if (p.socket === w.socket || (p.person === w.person && !w.mine)) continue;
        // Заблокированные, выключившие «Меня видно» и скрывшие эту игру не считаются; и сам смотрящий, скрыв игру, чужих в ней не видит
        if (!deps.privacy.visibleTo(w.person, p.person, p.game) || !deps.privacy.liveIn(w.person, p.game)) continue;
        let set = people.get(p.game);
        if (!set) people.set(p.game, (set = new Set()));
        set.add(p.person);
    }
    const n = {};
    for (const [game, set] of people) {
        const key = `${w.person}|${game}`;
        if (!access.has(key)) access.set(key, deps.may(w.person, game));
        if (await access.get(key)) n[game] = set.size;
    }
    return n;
}
// Люди этой же игры для одного смотрящего. Всё из памяти и синхронно (privacy после ready()): карт, клеток и статуса в строках нет.
// Один человек — одна строка, побеждает ближайшее «где»: h (моя комната) > m (другая карта) > t (не на карте)
function rosterFor(v) {
    const own = members.get(v.socket);
    const room = own && own.game === v.game ? own.key : '';
    const rows = new Map();
    for (const p of present.values()) {
        if (p.game !== v.game || p.socket === v.socket || (p.person === v.person && !v.mine)) continue;
        if (!deps.privacy.visibleTo(v.person, p.person, v.game)) continue;
        const m = members.get(p.socket);
        const w = m && m.game === v.game ? (room && m.key === room ? 'h' : 'm') : 't';
        const old = rows.get(p.person);
        if (old && RANK[old[2]] <= RANK[w]) continue;
        rows.set(p.person, [keyOfPerson(p.person), p.name || (m && m.name) || '', w, w === 'h' ? m.id : '']);
    }
    return [...rows.values()].sort((a, b) => RANK[a[2]] - RANK[b[2]] || a[1].localeCompare(b[1]));
}
// only — один смотрящий (только что подписался): очередь общей рассылки не трогаем
async function push(only) {
    if (!only) pushing = true;
    try {
        await deps.privacy.ready();
        const access = new Map();
        for (const w of [...(only ? [only] : watchers.values())]) {
            const n = await countFor(w, access);
            const text = JSON.stringify(n);
            if (!only && text === w.last) continue;
            w.last = text;
            if (watchers.get(w.socket) === w) toSocket(w.socket, 'gh:playing', { n });
        }
        // Список людей — каждому, у кого открыта игра; пропавший по сети (gone) остаётся в списках, чтобы не мигать. У новой записи
        // last пуст, поэтому первый список (даже пустой) приходит всегда: игра берёт его за точку отсчёта
        if (!only) {
            for (const v of [...present.values()]) {
                if (v.gone) continue;
                const l = rosterFor(v);
                const text = JSON.stringify(l);
                if (text === v.last) continue;
                v.last = text;
                if (present.get(v.socket) === v) toSocket(v.socket, 'gh:roster', { l });
            }
        }
    } finally {
        if (!only) {
            const again = pushing === 'again';
            pushing = false;
            if (again) wantPush();
        }
    }
}

// Раз в секунду: пропавшие сокеты дольше GRACE_MS; раз в минуту — доступ
function sweep() {
    const now = deps.now();
    for (const m of [...members.values()]) if (m.gone && now - m.gone > GRACE_MS) drop(m);
    for (const p of [...present.values()]) if (p.gone && now - p.gone > GRACE_MS) forget(p);
    // Запись комнаты без записи участника (сокет закрылся посреди входа и т. п.) — вечного призрака быть не должно
    for (const set of [...byRoom.values()]) for (const m of [...set]) if (members.get(m.socket) !== m) drop(m);
    // Счётчики входов по человеку (joinu:) сами не убираются, а окно у всех не больше минуты — старше уже ничего не считают
    for (const [k, c] of counters) if (now - c.at > 60e3) counters.delete(k);
    for (const [k, f] of finished) if (now - f.at > TRADE.KEEP_MS) finished.delete(k);
    if (now - (sweep.checked || 0) > RECHECK_MS) { sweep.checked = now; recheck().catch((e) => console.error('[Призраки]', e.message)); }
}

const counters = new Map();
function tooMany(key, max, ms) {
    const now = deps.now();
    const c = counters.get(key);
    if (!c || now - c.at > ms) { counters.set(key, { at: now, n: 1 }); return false; }
    c.n++;
    return c.n > max;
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
            console.error('[Призраки]', event, e.message);
            reply({ error: 'failed' });
        });
    });

    // Входы и выход одного сокета — по очереди: второй вызов не должен проскочить, пока первый ждёт базу, и оставить в комнате двойника
    let chain = Promise.resolve();
    let closed = false;
    const inOrder = (fn) => (msg, ack) => {
        chain = chain.then(() => fn(msg, ack)).catch((e) => { console.error('[Призраки]', e.message); ack({ error: 'failed' }); });
        return chain;
    };

    // { game, room, on, mine?, x, y, d, m, a, c, i }: войти в комнату карты. Уже был в другой — выходит оттуда (смена карты —
    // тот же вызов). Ответ { me, peers } или { error: 'off' | 'hidden' | 'not-found' | 'slow' | 'bad' }
    on('gh:join', inOrder(async (msg, ack) => {
        if (msg.on !== true) { const old = members.get(socket.id); if (old) drop(old); return ack({ error: 'off' }); }
        if (tooMany(`join:${socket.id}`, MAX_JOINS, 60e3) || tooMany(`joinu:${userId}`, MAX_JOINS_USER, 60e3)) return ack({ error: 'slow' });
        const fp = msg.room;
        const state = readState(msg);
        if (typeof msg.game !== 'string' || !isGameId(msg.game) || typeof fp !== 'string' || !/^[\w.:x-]{1,80}$/.test(fp) || !state) return ack({ error: 'bad' });
        // Всё, что ждёт базу, — до проверки сокета: после неё до записи в комнату ни одного await
        const [allowed, name] = await Promise.all([deps.may(userId, msg.game), deps.nameOf(userId), deps.privacy.ready()]);
        if (closed || socket.disconnected) return ack({ error: 'off' });
        if (!allowed) return ack({ error: 'not-found' });
        const old = members.get(socket.id);
        if (old) drop(old);
        // Аккаунт выключен или игра скрыта: после проверки доступа, чтобы закрытая игра отвечала как несуществующая
        if (!deps.privacy.liveIn(userId, msg.game)) return ack({ error: 'hidden' });
        // Свой прежний сокет, что пропал по сети, — это он же после переподключения: без него у других стояли бы двое
        for (const o of [...members.values()]) if (o.person === userId && o.gone) drop(o);
        const m = { id: rand(6), socket: socket.id, person: userId, name: cleanName(name), game: msg.game, key: keyOf(msg.game, fp), mine: msg.mine === true, gone: 0, dirty: false, pending: null, ...state };
        members.set(socket.id, m);
        let set = byRoom.get(m.key);
        if (!set) byRoom.set(m.key, (set = new Set()));
        for (const o of set) if (sees(o, m)) toSocket(o.socket, 'gh:peer', viewOf(m));
        const peers = [...set].filter((o) => sees(m, o)).map(viewOf);
        set.add(m);
        startTimer();
        wantPush();
        ack({ me: m.id, peers });
    }));

    // { x, y, d, m, a, c, i }: новое состояние. Тихо отбрасываем всё лишнее и неверное
    on('gh:st', (msg) => {
        const m = members.get(socket.id);
        if (!m) return;
        const s = readState(msg);
        if (!s) return;
        // Сверх частоты — не теряем последнее: оно применится на ближайшем тике, и призрак встанет, где игрок встал
        if (tooMany(`st:${socket.id}`, MAX_ST, 1000)) { m.pending = s; return; }
        m.pending = null;
        applyState(m, s);
        sendNow(m);
    });

    // { b } — показать шар номер b над героем, или { p } — фразу номер p (ровно одно из двух). Только тем, кто в комнате и видит этого
    // человека; сам он шар рисует у себя. Предел общий на шары и фразы
    on('gh:emote', (msg) => {
        const m = members.get(socket.id);
        if (!m || m.gone || (msg.b === undefined) === (msg.p === undefined)) return;
        const key = msg.b === undefined ? 'p' : 'b';
        const v = msg[key];
        if (!Number.isInteger(v) || v < 1 || v > (key === 'p' ? PHRASES : BALLOONS)) return;
        if (tooMany(`em:${socket.id}`, 1, EMOTE_MS)) return;
        for (const o of byRoom.get(m.key) || []) if (sees(o, m)) toSocket(o.socket, 'gh:emote', { id: m.id, [key]: v });
    });

    // { to, k, id, n }: предложить человеку рядом предмет. Ответ { ok, offerId } или { error: 'off' | 'bad' | 'far' | 'busy' | 'slow' }
    on('gh:offer', (msg, ack) => {
        const m = members.get(socket.id);
        if (!m || m.gone) return ack({ error: 'off' });
        const { k, id, n } = msg;
        if (!KINDS.includes(k) || !Number.isInteger(id) || id < 1 || id > 99999 || !Number.isInteger(n) || n < 1 || n > TRADE.MAX_N || typeof msg.to !== 'string') return ack({ error: 'bad' });
        const to = [...(byRoom.get(m.key) || [])].find((o) => o.id === msg.to);
        if (!to || !alive(to) || !sees(m, to) || to.person === m.person || Math.hypot(to.x - m.x, to.y - m.y) > TRADE.RANGE) return ack({ error: 'far' });
        if (giverOffer(m) || takerOffer(to)) return ack({ error: 'busy' });
        if (tooMany(`of:${userId}`, TRADE.MAX_PER_MIN, 60e3)) return ack({ error: 'slow' });
        const o = { id: rand(9), giver: m, to, k, item: id, n, state: 'open', timer: null };
        offers.set(o.id, o);
        arm(o, TRADE.OPEN_MS, 'expired');
        toSocket(to.socket, 'gh:offered', { offerId: o.id, name: m.name, k, id, n });
        ack({ ok: true, offerId: o.id });
    });
    // Даритель отозвал, пока получатель не ответил
    on('gh:cancel', (msg, ack) => {
        const m = members.get(socket.id);
        const o = m && giverOffer(m);
        if (o && o.state === 'open') finish(o, 'cancel');
        ack({ ok: true });
    });
    // { offerId, yes, full? }: ответ получателя. Только с его сокета и только на открытое предложение: повтор и чужой — «none»/«late»
    on('gh:answer', (msg, ack) => {
        const o = offers.get(msg.offerId);
        if (!o || o.to.socket !== socket.id) return ack({ error: 'none' });
        if (o.state !== 'open') return ack({ error: 'late' });
        if (msg.yes !== true) { finish(o, msg.full === true ? 'full' : 'declined'); return ack({ ok: true }); }
        if (!alive(o.giver) || !alive(o.to)) { finish(o, 'gone'); return ack({ ok: true }); }
        o.state = 'taking';
        arm(o, TRADE.STEP_MS, 'cancel');
        toSocket(o.giver.socket, 'gh:take', { offerId: o.id, k: o.k, id: o.item, n: o.n });
        ack({ ok: true });
    });
    // { offerId, ok }: игра дарителя убрала предмет (или у неё его нет). Только после этого предмет идёт получателю
    on('gh:taken', (msg) => {
        const o = offers.get(msg.offerId);
        if (!o) { if (msg.ok === true) report(socket, userId, msg.offerId); return; }
        if (o.giver.socket !== socket.id || o.state !== 'taking') return;
        if (msg.ok !== true) return finish(o, 'lacks');
        // Уже убрано, а получателя нет: сделка не состоялась, даритель получит предмет обратно
        if (!alive(o.to)) return finish(o, 'gone');
        o.state = 'giving';
        arm(o, TRADE.STEP_MS, 'gone');
        toSocket(o.to.socket, 'gh:give', { offerId: o.id, k: o.k, id: o.item, n: o.n });
    });
    // { offerId, ok, why? }: игра получателя добавила предмет. Не смогла (нет места) — предмет вернётся дарителю
    on('gh:given', (msg) => {
        const o = offers.get(msg.offerId);
        if (!o) { if (msg.ok === true) report(socket, userId, msg.offerId); return; }
        if (o.to.socket !== socket.id || o.state !== 'giving') return;
        finish(o, msg.ok === true ? 'done' : msg.why === 'full' ? 'full' : 'cancel');
    });
    on('gh:check', (msg) => report(socket, userId, msg.offerId));

    // { game, on }: у этого устройства открыта игра (окно игры, призраки включены) — или уже нет. Одна игра на сокет
    on('gh:open', inOrder(async (msg, ack) => {
        const old = present.get(socket.id);
        if (msg.on !== true) { if (old) forget(old); return ack({ ok: true }); }
        if (tooMany(`open:${socket.id}`, MAX_OPENS, 60e3)) return ack({ error: 'slow' });
        if (typeof msg.game !== 'string' || !isGameId(msg.game)) return ack({ error: 'bad' });
        const [allowed, name] = await Promise.all([deps.may(userId, msg.game), deps.nameOf(userId), deps.privacy.ready()]);
        if (!allowed) { if (old) forget(old); return ack({ error: 'not-found' }); }
        if (!deps.privacy.liveIn(userId, msg.game)) { if (old) forget(old); return ack({ error: 'hidden' }); }
        if (closed || socket.disconnected) return ack({ error: 'off' });
        // at — когда открыта: «Сейчас здесь» называет у человека самую свежую игру
        present.set(socket.id, { socket: socket.id, person: userId, game: msg.game, name: cleanName(name), mine: msg.mine === true, last: '', gone: 0, at: deps.now() });
        startTimer();
        wantPush();
        ack({ ok: true });
    }));
    // { on, mine }: подписка на счёт «играют»; сразу в ответ — текущее состояние. Повтор обновляет mine
    on('gh:watch', inOrder(async (msg, ack) => {
        if (msg.on !== true) { watchers.delete(socket.id); return ack({ ok: true }); }
        if (tooMany(`watch:${socket.id}`, MAX_WATCH, 60e3)) return ack({ error: 'slow' });
        await deps.privacy.ready();
        if (closed || socket.disconnected) return ack({ error: 'off' });
        if (!deps.privacy.liveIn(userId)) { watchers.delete(socket.id); return ack({ error: 'hidden' }); }
        const w = { socket: socket.id, person: userId, mine: msg.mine === true, last: '' };
        watchers.set(socket.id, w);
        await push(w);
        ack({ ok: true });
    }));

    // { k }: заблокировать человека из списка «людей в этой игре» (ключ строки gh:roster). Ключи знает только список: берём лишь тех,
    // у кого сейчас открыта та же игра, что у меня, — чужой ключ сервер не опознает. Ответ { ok } или { error: 'bad' | 'none' | 'slow' }
    on('gh:block', inOrder(async (msg, ack) => {
        if (typeof msg.k !== 'string' || msg.k.length > 16) return ack({ error: 'bad' });
        if (tooMany(`block:${userId}`, MAX_BLOCKS, 60e3)) return ack({ error: 'slow' });
        const me = present.get(socket.id);
        const p = me && [...present.values()].find((x) => x.game === me.game && x.person !== userId && keyOfPerson(x.person) === msg.k);
        if (!p) return ack({ error: 'none' });
        try { await deps.privacy.block(userId, p.person); } catch (e) { return ack({ error: e.status === 429 ? 'slow' : 'none' }); }
        wantPush();
        ack({ ok: true });
    }));

    on('gh:leave', inOrder((msg, ack) => {
        const m = members.get(socket.id);
        if (m) drop(m);
        ack({ ok: true });
    }));

    // Сокет пропал. Сервер разорвал его сам (выход, сброс пароля, закрытый вход) — убираем сразу; сеть — ждём переподключения
    socket.on('disconnect', (reason) => {
        closed = true;
        const m = members.get(socket.id);
        counters.delete(`st:${socket.id}`);
        counters.delete(`join:${socket.id}`);
        counters.delete(`em:${socket.id}`);
        counters.delete(`open:${socket.id}`);
        counters.delete(`watch:${socket.id}`);
        watchers.delete(socket.id);
        // Сеть мигнула — не мигаем и счётом: убираем только после GRACE_MS (sweep); сервер разорвал сам — сразу
        const p = present.get(socket.id);
        if (p) { if (reason === 'server namespace disconnect' || reason === 'server shutting down') forget(p); else p.gone = deps.now(); }
        if (!m) return;
        if (reason === 'server namespace disconnect' || reason === 'server shutting down') drop(m);
        else { m.gone = deps.now(); ended(m); }
    });
}

function readState(msg) {
    const x = num(msg.x, -1, 4095), y = num(msg.y, -1, 4095);
    const c = msg.c === '' ? '' : spriteOf(msg.c);
    const i = Number.isInteger(msg.i) && msg.i >= 0 && msg.i <= 7 ? msg.i : null;
    if (x === null || y === null || ![2, 4, 6, 8].includes(msg.d) || c === null || i === null) return null;
    return { x, y, d: msg.d, m: msg.m ? 1 : 0, a: Number.isInteger(msg.a) && msg.a >= 0 && msg.a <= STATUS_MAX ? msg.a : msg.a ? 1 : 0, c, i };
}

module.exports = { attach, recheck, reblock, renamed, onPrivacy, sweep, flush, deps, members, byRoom, present, watchers, pushNow: () => push(), PLAYING_MS, MAX_OPENS, MAX_WATCH, counters, timerActive: () => !!timer, stopTimer, stopPush, GRACE_MS, MAX_ST, MAX_JOINS, MAX_JOINS_USER, MAX_NAME, MAX_MSG, EMOTE_MS, BALLOONS, PHRASES, STATUS_MAX, offers, finished, TRADE };
