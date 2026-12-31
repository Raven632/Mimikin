// «Играть вместе», сторона хозяина: эта страница игры (сервер игр, в рамке библиотеки). Холст игры и её звук уходят гостям по
// WebRTC, нажатия гостей приходят обратно по каналу данных. Связи с сервером у страницы игры нет (CSP connect-src 'self'), поэтому
// знакомство (SDP, ICE) идёт через рамку: postMessage ↔ страница библиотеки (GameFrame) ↔ socket.io ↔ гость. Картинка и нажатия
// идут напрямую между браузерами. Грузит этот файл rpg-fixes (setupTogether) при открытии комнаты (по запросу «можно ли «Вдвоём»»)
// и по первому гостю: игре, которую никто не смотрит, он почти ничего не стоит.
//
// Здесь же — правила комнаты, потому что решать может только сама игра: «Вместе» (жмут все, движок видит «или»), «По очереди»
// (жмёт один — остальных, и хозяина тоже, не слышно), «Только смотреть» (гостей не слышно). Гость без права на меню не откроет
// меню игры (там сейвы хозяина): его Esc/X на карте без сообщения и касание кнопки меню MZ отбрасываются. Четвёртый режим —
// «Вдвоём»: один гость (или второй геймпад у компьютера) водит второго героя отряда по карте и выбирает ходы за его героев в бою,
// всё остальное у хозяина (раздел «Вдвоём» ниже).
// Гость получает только поток и короткое состояние («меню», «пауза», «свернул», «встала», «закончилась»): наши окна (⚙,
// перемотка, подсказки, читы) — отдельный слой поверх холста, в поток не попадают, и гостю вместо застывшего кадра — плашка.
// Плагины игры работают в этой же странице, поэтому всё, что приходит от гостя, — по белому списку
(() => {
    'use strict';
    if (window.parent === window || window.__rpgTogether) return;
    const now = () => performance.now();
    // Отвечать — только рамке библиотеки: её адрес знает браузер (Chrome, Safari) или ?lib= от библиотеки
    const parentOrigin = (() => {
        try { if (location.ancestorOrigins && location.ancestorOrigins[0]) return location.ancestorOrigins[0]; } catch (e) { /* */ }
        try { return new URL(new URLSearchParams(location.search).get('lib') || '').origin; } catch (e) { return '*'; }
    })();
    const post = (m) => window.parent.postMessage(Object.assign({ type: 'rpg:tg' }, m), parentOrigin);

    const peers = new Map();   // номер гостя → { pc, dc, video, held: Map(клавиша → нажата), same, relay, q, n, win, last, chain }
    let cfg = { ice: [], down: false, fps60: false, fps60Set: false };
    let rules = { mode: 'together', holder: 'host', guestMenu: false, labels: {} };
    let canvasTrack = null, audioTrack = null, compTrack = null, ctx = null, dest = null;
    let status = 'live', statusSent = 0, ended = false;

    // Клавиши гостя — только игровые: стрелки, Enter/Space/Z, Esc/X, Shift, Ctrl, PgUp/PgDn, Q/W. Наши горячие клавиши
    // (P, Backspace, H, M, A, V, T, читы) отсюда не нажать
    const KEYS = {
        13: ['Enter', 'Enter'], 27: ['Escape', 'Escape'], 32: [' ', 'Space'], 16: ['Shift', 'ShiftLeft'], 17: ['Control', 'ControlLeft'],
        33: ['PageUp', 'PageUp'], 34: ['PageDown', 'PageDown'], 37: ['ArrowLeft', 'ArrowLeft'], 38: ['ArrowUp', 'ArrowUp'],
        39: ['ArrowRight', 'ArrowRight'], 40: ['ArrowDown', 'ArrowDown'], 81: ['q', 'KeyQ'], 87: ['w', 'KeyW'], 88: ['x', 'KeyX'], 90: ['z', 'KeyZ'],
    };
    const nameOf = (kc) => { try { return Input.keyMapper[kc] || ''; } catch (e) { return ''; } };
    const MENU_NAMES = ['escape', 'menu', 'cancel'];

    // ---- Нажатия ----
    // Нажатие и отпускание пришли почти вместе (сеть собрала их в один пакет, хозяин рисует медленно, клик короче кадра) —
    // движок не увидел бы нажатия, а часть плагинов не листает сообщение, если ok зажат меньше трёх кадров (прототип, вывод 1).
    // Поэтому нажатие гостя держим не меньше 3 кадров игры и 60 мс — как короткое нажатие человека
    const MIN_FRAMES = 3, MIN_MS = 60;
    let frames = 0;
    const later = [];          // отложенные отпускания: { at: кадр, t: время, fn }
    const holdUntil = (down) => ({ at: down.f + MIN_FRAMES, t: down.t + MIN_MS });
    const due = (x) => frames >= x.at && now() >= x.t;
    const anyHolds = (kc, except) => {
        for (const p of allPeers()) if (p !== except && p.held.has(kc) && mayPress(p) && (p.route.get(kc) || 'input') === 'input') return true;
        return false;
    };
    // Чужая клавиша: событие для плагинов, что слушают клавиатуру сами, и прямо в состояние движка — часть плагинов отсекает
    // ненастоящие нажатия (как экранные кнопки rpg-fixes, sendPhys)
    function fire(kc, down) {
        const k = KEYS[kc];
        // Наши окна (перемотка, подсказки, читы) слушают клавиатуру сами: Enter гостя в перемотке перенёс бы игру хозяина, Esc
        // закрыл бы окно. Пока они открыты, нажатие гостя — только в состояние движка; отпускание — всем, чтобы ничего не залипло. Место П —
        // карточка человека, «Рядом», окно обмена: игра под ними идёт, «в меню» гостю не пишем, но закрывать их у хозяина не ему
        const panel = window.__rpgPanel ? window.__rpgPanel.top() : '';
        if (!down || !(oursOpen() || (panel && panel !== 'together'))) {
            const ev = new KeyboardEvent(down ? 'keydown' : 'keyup', { bubbles: true, cancelable: true, key: k[0], code: k[1] });
            Object.defineProperty(ev, 'keyCode', { get: () => kc });
            Object.defineProperty(ev, 'which', { get: () => kc });
            ev.__tg = true;
            document.dispatchEvent(ev);
        }
        const name = nameOf(kc);
        try { if (name && Input._currentState) Input._currentState[name] = down || remoteNames().has(name); } catch (e) { /* движок ещё не загружен */ }
    }
    function press(peer, kc) {
        if (peer.held.has(kc)) return;
        const route = routeOf(peer);
        // Два «дальше» подряд от двоих за 250 мс — одно: иначе строка пролистнётся лишний раз
        if (route === 'input' && coopP2(peer) && OK_KCS.includes(kc) && coopCtx() === 'msg') {
            if (now() - coop.hostOk < DEBOUNCE_MS) { peer.held.set(kc, { f: frames, t: now() }); peer.route.set(kc, 'dead'); return; }
            coop.p2Ok = now();
        }
        const first = !anyHolds(kc, peer);
        peer.held.set(kc, { f: frames, t: now() });
        peer.route.set(kc, route);
        if (route === 'pad') padPress(kc);
        else if (route === 'input' && first) fire(kc, true);
    }
    function lift(peer, kc) {
        const down = peer.held.get(kc);
        if (!down) return;
        const go = () => {
            if (peer.held.get(kc) !== down) return;   // за это время нажали снова
            peer.held.delete(kc);
            const route = peer.route.get(kc) || 'input';
            peer.route.delete(kc);
            if (route === 'input' && !anyHolds(kc, peer)) fire(kc, false);
        };
        if (due(holdUntil(down))) go(); else later.push(Object.assign(holdUntil(down), { fn: go }));
    }
    function releaseAll(peer) {
        for (const kc of [...peer.held.keys()]) {
            const route = peer.route.get(kc) || 'input';
            peer.held.delete(kc);
            peer.route.delete(kc);
            if (route === 'input' && !anyHolds(kc, peer)) fire(kc, false);
        }
        if (peer.touch) { touch('up', peer.touch[0], peer.touch[1], peer, true); }
    }
    // Что держат гости, которых сейчас слышно, — именами движка («ok», «left»…)
    function remoteNames() {
        const out = new Set();
        for (const p of allPeers()) if (mayPress(p)) for (const kc of p.held.keys()) { const n = (p.route.get(kc) || 'input') === 'input' && nameOf(kc); if (n) out.add(n); }
        return out;
    }

    // Касание гостя — в долях кадра (0..1) → точка холста. Те же имена у MV и MZ
    function touch(t, x, y, peer, force) {
        if (typeof TouchInput === 'undefined' || typeof Graphics === 'undefined') return;
        const X = Math.round(Math.min(1, Math.max(0, x)) * Graphics.width);
        const Y = Math.round(Math.min(1, Math.max(0, y)) * Graphics.height);
        if (t === 'down') {
            if (!force && noMenuFor(peer) && onMenuButton(X, Y)) return;
            const route = routeOf(peer);
            peer.touch = [x, y, { f: frames, t: now() }];
            peer.touchRoute = route;
            // Второй герой на свободной карте идёт к клетке под пальцем; не его экран — касание никуда
            if (route === 'pad') { coopTarget(X, Y); return; }
            if (route === 'dead') return;
            TouchInput._screenPressed = true;
            TouchInput._pressedTime = 0;
            TouchInput._onTrigger(X, Y);
        } else if (t === 'move' && peer.touch) {
            peer.touch[0] = x; peer.touch[1] = y;
            if (peer.touchRoute === 'pad') coopTarget(X, Y);
            else if (peer.touchRoute !== 'dead') TouchInput._onMove(X, Y);
        } else if (t === 'up' && peer.touch) {
            const down = peer.touch[2];
            // Отпускание может прийти дважды (гость отпустил и сверка «что зажато» сказала то же): второе — пустое
            const go = () => {
                if (!peer.touch || peer.touch[2] !== down) return;
                const route = peer.touchRoute;
                peer.touch = null;
                peer.touchRoute = '';
                if (route === 'pad' || route === 'dead') return;
                TouchInput._screenPressed = false;
                TouchInput._onRelease(X, Y);
            };
            if (force || peer.touchRoute === 'pad' || peer.touchRoute === 'dead' || due(holdUntil(down))) go(); else later.push(Object.assign(holdUntil(down), { fn: go }));
        }
    }
    // ---- Правила комнаты ----
    // Слышно ли этого гостя сейчас: «Только смотреть» — нет; «По очереди» — только того, у кого управление
    // «Вдвоём»: слышно только второго героя; что именно из его ввода дойдёт до игры, решает route (routeOf)
    const mayPress = (p) => (rules.mode === 'coop' ? coopP2(p) : rules.mode !== 'watch' && (rules.mode !== 'turns' || rules.holder === p.id)) && status !== 'paused';
    // В бою «Вдвоём» хозяина не слышно, пока выбирают за героя второго
    const hostMayPress = () => (rules.mode !== 'turns' || rules.holder === 'host') && !(coop.on && coopCtx() === 'battle' && battleOwner() === 'p2');
    // Меню игры — это её сейвы, то есть сейвы хозяина. Своё второе устройство открывает его всегда, другой человек — если хозяин разрешил
    const noMenuFor = (p) => coopP2(p) || (!p.same && !rules.guestMenu);
    // На карте, когда нет ни сообщения, ни выбора, Esc/X открывают меню игры; в окнах — просто «назад»
    function onFreeMap() {
        try {
            return SceneManager._scene instanceof Scene_Map && !$gameMessage.isBusy() && !(SceneManager._scene.isBusy && SceneManager._scene.isBusy());
        } catch (e) { return false; }
    }
    // Кнопка меню MZ на карте (Sprite_Button «menu»): касание по ней открывает то же меню
    function onMenuButton(X, Y) {
        if (!onFreeMap()) return false;
        try {
            const b = SceneManager._scene._menuButton;
            if (!b || !b.visible || !b.worldTransform) return false;
            const bx = b.worldTransform.tx, by = b.worldTransform.ty;
            return X >= bx && X < bx + b.width && Y >= by && Y < by + b.height;
        } catch (e) { return false; }
    }

    // ---- «Вдвоём» ----
    // Второй герой — спутник №1 (Game_Followers.follower(0)): пока режим включён, он отвязан от цепочки и ходит от ввода одного гостя
    // (или второго геймпада у компьютера). Игра по-прежнему считает героем хозяина ($gamePlayer): двери, переходы, ловушки, камера и
    // сюжет — его. В данные игры и сейвы ничего не пишем: только свои функции на объектах движка (не на прототипах; JSON их не
    // сохраняет) и переменные этого файла, всё снимается при выходе из режима. Первая же ошибка в наших хуках — режим сам
    // выключается (coop-off), хозяин остаётся в «Вместе». Ввод второго героя в Input._currentState не попадает: на свободной карте
    // его клавиши — это «пульт» (route 'pad'), в сообщении и в его ход в бою — обычные (route 'input'), иначе — никуда (route 'dead')
    const OK_KCS = [13, 32, 90], BACK_KCS = [27, 88], ARROW_DIR = { 37: 4, 38: 8, 39: 6, 40: 2 };
    const DEBOUNCE_MS = 250, MARK_COLOR = '#d8b24a';
    // Слоты в бою: первый и третий — хозяину, второй и четвёртый — второму герою (номера с нуля)
    const SECOND_SLOTS = [1, 3];
    const coop = { on: false, dead: false, at: null, ctxKey: '', okQ: 0, backQ: 0, target: null, run: false, free: false, vis: false,
        couch: null, wait: 0, mark: null, note: null, padIdx: -1, padJoined: false, padMute: false, padKeys: null, padSent: '', padNote: null, padSeen: new Set(), hostOk: 0, p2Ok: 0, gatherAt: 0 };
    const allPeers = () => (coop.couch ? [...peers.values(), coop.couch] : [...peers.values()]);
    const coopP2 = (p) => coop.on && rules.mode === 'coop' && (p.pad === true || rules.holder === p.id);
    const sceneIs = (name) => { try { return typeof globalThis[name] !== 'undefined' && SceneManager._scene instanceof globalThis[name]; } catch (e) { return false; } };

    // Какие игры не берём: герой ходит по-своему (пиксельное, аналоговое движение) или бой идёт прямо на карте. null — игра ещё грузится
    const BAD_PLUGIN = /analogmove|qmovement|altimit|pixel.?move|actionrpg|action.?battle|(^|[^a-z])abs([^a-z]|$)|chrono|srpg|(^|[^a-z])tbs([^a-z]|$)/i;
    function coopCaps() {
        try {
            if (typeof Utils === 'undefined') return { ok: null };
            if (Utils.RPGMAKER_NAME && !/^M[VZ]$/.test(Utils.RPGMAKER_NAME)) return { ok: false, why: 'engine' };
            if (typeof Game_Followers === 'undefined' || typeof BattleManager === 'undefined' || typeof $plugins === 'undefined') return { ok: null };
            if (typeof Scene_Map === 'undefined' || !Game_Followers.prototype.follower) return { ok: false, why: 'engine' };
            return ($plugins || []).some((pl) => pl && pl.status !== false && BAD_PLUGIN.test(pl.name || '')) ? { ok: false, why: 'plugin' } : { ok: true };
        } catch (e) { return { ok: false, why: 'engine' }; }
    }
    // Рамке: можно ли «Вдвоём» в этой игре. Игра может ещё грузиться — спрашиваем раз в секунду не дольше полутора минут
    let capsSent = '', capsTimer = 0, capsTries = 0;
    function postCaps(force) {
        const c = coopCaps();
        const key = c.ok === null ? '' : c.ok ? 'ok' : c.why;
        if (c.ok !== null && (force || key !== capsSent)) { capsSent = key; post({ what: 'caps', coop: c.ok, why: c.why || '' }); }
        if (c.ok === null && !capsTimer && capsTries < 90) {
            capsTimer = setInterval(() => {
                capsTries++;
                if (coopCaps().ok !== null || capsTries >= 90) { clearInterval(capsTimer); capsTimer = 0; postCaps(true); }
            }, 1000);
        }
        return c;
    }

    // Что сейчас на экране: map — карта свободна; msg — сообщение или выбор; battle — бой; event — событие идёт без текста; other — меню,
    // сейвы, титул, наши окна
    function coopCtx() {
        try {
            if (oursOpen()) return 'other';
            if (typeof $gameMessage !== 'undefined' && $gameMessage && $gameMessage.isBusy()) return 'msg';
            if (sceneIs('Scene_Battle')) return 'battle';
            if (sceneIs('Scene_Map')) return $gameMap.isEventRunning() ? 'event' : 'map';
        } catch (e) { /* */ }
        return 'other';
    }
    // Чей выбор в бою: BattleManager.actor() (его же держат Yanfly и VisuStella). Нет героя (команды отряда, сообщения) — хозяин
    function battleOwner() {
        try {
            if (!sceneIs('Scene_Battle')) return '';
            const a = BattleManager.actor && BattleManager.actor();
            if (!a) return 'host';
            const members = $gameParty.battleMembers ? $gameParty.battleMembers() : $gameParty.members();
            return SECOND_SLOTS.includes(members.indexOf(a)) ? 'p2' : 'host';
        } catch (e) { return 'host'; }
    }
    // Куда идёт ввод второго героя сейчас
    function routeOf(p) {
        if (!coopP2(p)) return 'input';
        const c = coopCtx();
        if (c === 'map') return 'pad';
        if (c === 'msg' || (c === 'battle' && battleOwner() === 'p2')) return 'input';
        return 'dead';
    }
    // Экран сменился (сообщение началось, ход перешёл к другому): что второй герой держал «для игры» — считаем отпущенным, пока не
    // отпустит: зажатое OK не должно сработать в новом окне
    function reroute() {
        for (const p of allPeers()) {
            if (!coopP2(p)) continue;
            for (const [kc, r] of [...p.route]) if (r === 'input') { p.route.set(kc, 'dead'); if (!anyHolds(kc, p)) fire(kc, false); }
        }
    }
    function padPress(kc) {
        // Нажатие ждёт своего кадра не дольше 24 кадров игры (0,4 с на 60 кадрах); номер кадра +1, чтобы 0 значил «нет»
        if (OK_KCS.includes(kc)) coop.okQ = frames + 1;
        else if (BACK_KCS.includes(kc)) coop.backQ = frames + 1;
    }
    // Последняя зажатая стрелка пульта: 4, 6, 8, 2 или 0
    function padDir() {
        let best = 0, at = -1;
        for (const p of allPeers()) {
            if (!coopP2(p)) continue;
            for (const [kc, d] of p.held) if (p.route.get(kc) === 'pad' && ARROW_DIR[kc] && d.t >= at) { at = d.t; best = ARROW_DIR[kc]; }
        }
        return best;
    }
    // Второй геймпад у компьютера: хозяин и второй герой за одним экраном. Его кнопки идут тем же путём, что и клавиши гостя.
    // Первый геймпад (с наименьшим номером) и клавиатура остаются хозяину; вторым героем становится следующий — он же пропадает
    // из движка (Input._updateGamepadState), иначе игра слышала бы обоих как одного. A — «действие», B — «встать рядом»,
    // X — Shift, LB/RB — PageUp/PageDown (смена героя в бою). Y — меню — только хозяину: второй его не открывает
    const PAD_MAP = { 0: 13, 1: 88, 2: 16, 4: 33, 5: 34, 12: 38, 13: 40, 14: 37, 15: 39 };
    // Стик: засчитывается за порогом 0,5, отпускается ниже 0,35 — дрожь вокруг порога не дёргает героя; из двух осей
    // берётся большая (диагональ стика — одно направление, как у крестовины)
    const PAD_ON = 0.5, PAD_OFF = 0.35;
    const PAD_TEXT = { ru: 'Второй геймпад: нажмите A, чтобы играть вторым героем', de: 'Zweites Gamepad: A drücken, um den zweiten Helden zu steuern', en: 'Second gamepad: press A to play the second hero' };
    function padKeys(gp, prev) {
        const out = new Set();
        const down = (i) => { const b = gp.buttons && gp.buttons[i]; return !!(b && (b.pressed || b.value > 0.5)); };
        for (const [b, kc] of Object.entries(PAD_MAP)) if (down(b)) out.add(kc);
        const num = (v) => (Number.isFinite(v) ? v : 0);
        const ax = num(gp.axes && gp.axes[0]), ay = num(gp.axes && gp.axes[1]);
        const lim = (kc) => (prev && prev.has(kc) ? PAD_OFF : PAD_ON);
        if (Math.abs(ax) >= Math.abs(ay)) {
            if (ax < 0 && -ax > lim(37)) out.add(37);
            else if (ax > 0 && ax > lim(39)) out.add(39);
        } else if (ay < 0 && -ay > lim(38)) out.add(38);
        else if (ay > 0 && ay > lim(40)) out.add(40);
        return out;
    }
    const padAny = (gp) => (gp.buttons ? Array.from(gp.buttons).some((b) => b && (b.pressed || b.value > 0.5)) : false);
    // Какой геймпад — второй: уже занявший место остаётся, пока подключён; иначе следующий за первым. Один геймпад — второго нет
    function padPick() {
        let list = [];
        try { list = Array.from((typeof navigator.getGamepads === 'function' && navigator.getGamepads()) || []).filter((g) => g && g.connected); } catch (e) { /* */ }
        list.sort((a, b) => a.index - b.index);
        if (coop.padIdx >= 0) { const g = list.find((x) => x.index === coop.padIdx); if (g) return g; }
        return list.length > 1 ? list[1] : null;
    }
    function padState(s) {
        if (s === coop.padSent) return;
        coop.padSent = s;
        post({ what: 'pad', s });
        coopPadNote(s === 'wait');
    }
    // Записка один раз за всё время (localStorage), в нашем слое внизу экрана; сама уходит через 10 секунд или когда геймпад вошёл
    function coopPadNote(show) {
        if (!show) { if (coop.padNote) { coop.padNote.remove(); coop.padNote = null; } return; }
        if (coop.padNote) return;
        try { if (localStorage.getItem('mimikin.padHint')) return; localStorage.setItem('mimikin.padHint', '1'); } catch (e) { return; }
        const n = coop.padNote = document.createElement('div');
        n.id = '_coop_pad';
        n.setAttribute('role', 'status');
        n.textContent = PAD_TEXT[String(navigator.language || 'en').slice(0, 2)] || PAD_TEXT.en;
        // Вид — общей плашки поверх игры (_mk_plate в rpg-fixes: тёплая подложка, тонкая золотая рамка, шрифт библиотеки), а не своя
        n.style.cssText = 'position:fixed;bottom:14px;left:50%;transform:translateX(-50%);z-index:2147483000;padding:5px 14px;pointer-events:none;'
            + 'background:var(--mk-plate,rgba(8,7,6,.92));border:1px solid var(--mk-line-window,rgba(232,210,160,.14));border-radius:var(--mk-radius-sm,6px);color:var(--mk-text,#e8dfc8);font:500 13px/1.35 var(--mk-font,system-ui,sans-serif)';
        document.body.appendChild(n);
        setTimeout(() => { if (coop.padNote === n) coopPadNote(false); }, 10000);
    }
    // Кнопки геймпада, зажатые в движке в миг, когда он ему стал не виден, оставили бы героя хозяина идти сам. Снимаем только те,
    // что второй геймпад сам включил (coop.padSeen, см. Input._updateGamepadState ниже): стрелка, которую хозяин держит на
    // клавиатуре, не дёргается. Кнопки, которые держат гости, тоже не трогаем
    function unstickPad() {
        try {
            const seen = coop.padSeen;
            coop.padSeen = new Set();
            if (!Input._currentState) return;
            const held = remoteNames();
            for (const n of seen) if (!held.has(n)) Input._currentState[n] = false;
        } catch (e) { /* движок ещё не загружен */ }
    }
    function pollCouch() {
        // Второго героя водит гость — геймпад не нужен, движку его отдаём
        if (rules.holder !== 'host') {
            if (coop.couch) releaseAll(coop.couch);
            coop.padIdx = -1; coop.padJoined = false;
            padState('');
            return;
        }
        if (!coop.couch) coop.couch = { id: 'pad', pad: true, held: new Map(), route: new Map(), touch: null, touchRoute: '', same: true, last: now() };
        const c = coop.couch, gp = padPick(), want = new Set();
        if (!gp) {
            // Геймпад отключили (или его не было): всё отпущено, при возвращении — снова «нажмите A»
            coop.padIdx = -1; coop.padJoined = false; coop.padMute = false; coop.padKeys = null;
            padState('none');
        } else {
            // Геймпад только что пропал из движка (Input._updateGamepadState): что он успел зажать, движок сам уже не отпустит
            if (coop.padIdx !== gp.index) unstickPad();
            coop.padIdx = gp.index;
            if (!coop.padJoined) {
                // Входит первым нажатием любой кнопки; само это нажатие игре не отдаём, пока кнопку не отпустят
                if (padAny(gp)) { coop.padJoined = true; coop.padMute = true; }
            } else if (coop.padMute) {
                if (!padAny(gp) && padKeys(gp).size === 0) coop.padMute = false;
            } else {
                coop.padKeys = padKeys(gp, coop.padKeys);
                for (const kc of coop.padKeys) want.add(kc);
            }
            padState(coop.padJoined ? 'on' : 'wait');
        }
        for (const kc of [...c.held.keys()]) if (!want.has(kc)) lift(c, kc);
        for (const kc of want) press(c, kc);
    }
    function coopTarget(X, Y) {
        try { coop.target = { x: $gameMap.canvasToMapX(X), y: $gameMap.canvasToMapY(Y) }; } catch (e) { /* */ }
    }

    // Один из спутников включает вместо героя «тень»: копию героя хозяина, когда в отряде он один
    function coopAttach() {
        if (typeof $gamePlayer === 'undefined' || !$gamePlayer || !$gamePlayer.followers) return false;
        const fs = $gamePlayer.followers(), f = fs && fs.follower(0);
        if (!f) { fall('engine'); return false; }
        if (coop.at && coop.at.fs === fs && coop.at.f === f) return true;
        coopDetach(false);
        const at = coop.at = { fs, f, undo: [], chase: f.chaseCharacter, upd: f.update, skip: false };
        const put = (o, name, fn) => { at.undo.push([o, name, Object.prototype.hasOwnProperty.call(o, name), o[name]]); o[name] = fn; };
        // Свой хук не должен ронять игру: ошибка — режим выключается, а вызов идёт как в игре
        const safe = (fn, orig) => function () {
            try { return fn.apply(this, arguments); } catch (e) { fall('error', e); return orig ? orig.apply(this, arguments) : undefined; }
        };
        const chase = f.chaseCharacter, through = f.isThrough, cpass = f.canPass, upd1 = f.update, cname = f.characterName, cidx = f.characterIndex;
        const upd = fs.updateMove, sync = fs.synchronize;
        // Пока второй ходит сам, за героем он не бежит; в сборе и в сценах — как обычный спутник
        put(f, 'chaseCharacter', safe(function () { if (!coop.free) return chase.apply(this, arguments); return undefined; }, chase));
        // Стены держат, пока он свободен; когда догоняет хозяина или стоит в сцене — проходит насквозь, как спутник игры
        put(f, 'isThrough', safe(function () { return coop.free && !coop.run ? false : through.apply(this, arguments); }, through));
        // Проходимость — как у героя хозяина: в игре спутник всегда «сквозь», и плагины карты (регионы, столкновения) его правил не знают
        // — canPass спутника у них бросает ошибку. У героя правила есть, поэтому спрашиваем его, с клетки второго
        put(f, 'canPass', safe(function (x, y, d) { return coop.free && !coop.run ? $gamePlayer.canPass(x, y, d) : cpass.apply(this, arguments); }, cpass));
        // Картинка «тени» и спутника при выключенных в игре спутниках — подменяем ответ, а не пишем (setImage ушёл бы в сейв)
        put(f, 'characterName', safe(function () {
            const own = cname.apply(this, arguments);
            if (own || !coop.vis) return own;
            const a = this.actor && this.actor();
            return a ? a.characterName() : $gamePlayer.characterName();
        }, cname));
        put(f, 'characterIndex', safe(function () {
            if (cname.apply(this, []) || !coop.vis) return cidx.apply(this, arguments);
            const a = this.actor && this.actor();
            return a ? a.characterIndex() : $gamePlayer.characterIndex();
        }, cidx));
        // Шаг второго рисуется кадр за кадром: часть игр обновляет спутников только пока идёт герой, и второй застывал бы посреди шага.
        // Пока он свободен, обновляем его сами в начале кадра (coopTick), а обновление игры в этом же кадре пропускаем — не дважды
        put(f, 'update', safe(function () {
            if (coop.free && at.skip) { at.skip = false; return undefined; }
            return upd1.apply(this, arguments);
        }, upd1));
        // Остальные спутники идут за героем хозяина, а не за вторым
        put(fs, 'updateMove', safe(function () {
            const d = this._data;
            if (!coop.free || !Array.isArray(d) || (this.areGathering && this.areGathering())) return upd.apply(this, arguments);
            for (let i = d.length - 1; i >= 1; i--) d[i].chaseCharacter(i > 1 ? d[i - 1] : $gamePlayer);
            return undefined;
        }, upd));
        // Переход на другую карту и «переставить героя»: движок ставит спутников на клетку героя — второго ставим рядом
        put(fs, 'synchronize', safe(function () {
            const r = sync.apply(this, arguments);
            if (coop.on) coopPlace(f);
            return r;
        }, sync));
        if (sceneIs('Scene_Map')) coopPlace(f);
        return true;
    }
    function coopDetach(place) {
        const at = coop.at;
        if (!at) return;
        coop.at = null;
        for (const [o, name, own, val] of at.undo.reverse()) { if (own) o[name] = val; else delete o[name]; }
        coop.free = coop.run = false;
        if (place) { try { at.f.locate($gamePlayer.x, $gamePlayer.y); at.f.setDirection($gamePlayer.direction()); } catch (e) { /* */ } }
        coopMark(true);
    }
    // Поставить второго рядом с героем хозяина: за спиной, потом по сторонам; нет места — на его клетку (оттуда он выйдет сам)
    function coopPlace(f) {
        const h = $gamePlayer;
        let x = h.x, y = h.y;
        try {
            for (const d of [10 - h.direction(), 4, 6, 8, 2]) {
                if (h.canPass(h.x, h.y, d)) { x = $gameMap.roundXWithDirection(h.x, d); y = $gameMap.roundYWithDirection(h.y, d); break; }
            }
        } catch (e) { x = h.x; y = h.y; }
        f.locate(x, y);
        f.setDirection(h.direction());
        coop.target = null;
        coop.okQ = coop.backQ = 0;
    }
    // Клетка (со смещением на шаг) на экране: камера остаётся на хозяине, дальше края второй не уходит
    function onScreen(f, d, slack) {
        const x = $gameMap.roundXWithDirection(f.x, d || 0), y = $gameMap.roundYWithDirection(f.y, d || 0);
        const ax = $gameMap.adjustX(x), ay = $gameMap.adjustY(y), tx = $gameMap.screenTileX(), ty = $gameMap.screenTileY();
        return ax >= -0.5 - slack && ax <= tx - 0.5 + slack && ay >= -0.5 - slack && ay <= ty - 0.5 + slack;
    }
    const RISKY_TEXT = /transfer|reserveTransfer|teleport|warp|gotoTitle|SceneManager\.(push|goto)|Scene_(Menu|Save|Load|Shop|Gameover|Title)|\bsave|\bmenu|\bshop/i;
    // Двери, переходы и ловушки в первой версии — только у хозяина: событие с «Перенос игрока», меню, сейвом или магазином (в нём
    // самом или в общем) второй не запускает; скрипты и команды плагинов — по словам в тексте
    function coopRisky(ev, depth) {
        const list = (ev.list && ev.list()) || [];
        for (const c of list) {
            // Перенос (201, 202), меню, сейв, конец игры, возврат на титул (351–354), магазин (302) — решения хозяина
            if (c.code === 201 || c.code === 202 || (c.code >= 351 && c.code <= 354) || c.code === 302) return true;
            // Скрипт и команда плагина: перенос, меню, сцены по названию в тексте
            if ((c.code === 355 || c.code === 655 || c.code === 356) && RISKY_TEXT.test(String((c.parameters && c.parameters[0]) || ''))) return true;
            if (c.code === 117 && (depth || 0) < 3 && typeof $dataCommonEvents !== 'undefined') {
                const ce = $dataCommonEvents[c.parameters[0]];
                if (ce && coopRisky({ list: () => ce.list }, (depth || 0) + 1)) return true;
            }
        }
        return false;
    }
    // «Действие» второго: как кнопка у героя — события «здесь» и перед ним (через прилавок тоже), но только с запуском «кнопкой действия»
    function coopAction(f) {
        if ($gameMap.isEventRunning() || $gameMessage.isBusy()) return;
        const start = (x, y, normal) => {
            for (const ev of $gameMap.eventsXy(x, y)) {
                if (!ev.isTriggerIn([0]) || ev.isNormalPriority() !== normal || coopRisky(ev)) continue;
                ev.start();
                // NPC поворачивается к тому, кто заговорил, а не к герою хозяина
                if (!ev.isStarting || ev.isStarting()) { try { ev.turnTowardCharacter(f); } catch (e) { /* */ } }
            }
        };
        start(f.x, f.y, false);
        if ($gameMap.isAnyEventStarting()) return;
        const d = f.direction(), x2 = $gameMap.roundXWithDirection(f.x, d), y2 = $gameMap.roundYWithDirection(f.y, d);
        start(x2, y2, true);
        if (!$gameMap.isAnyEventStarting() && $gameMap.isCounter(x2, y2)) start($gameMap.roundXWithDirection(x2, d), $gameMap.roundYWithDirection(y2, d), true);
    }
    // Свободна ли карта для второго: нет событий, сообщений, наших окон, сбора, транспорта, перехода
    function coopFree() {
        if (!sceneIs('Scene_Map') || oursOpen()) return false;
        const h = $gamePlayer, sc = SceneManager._scene;
        if (!h.canMove() || h.isTransferring() || h.isInVehicle() || (sc.isBusy && sc.isBusy())) return false;
        return coop.vis;
    }
    function coopTick() {
        const at = coop.at, f = at.f, fs = at.fs;
        // Виден, если спутники включены; при выключенных в игре настройках — всегда, кроме сцен, где герой прозрачен
        coop.vis = !$gamePlayer.isTransparent() && (!!fs.isVisible() || (typeof $dataSystem !== 'undefined' && $dataSystem && $dataSystem.optFollowers === false));
        coop.free = coopFree();
        // Игра ждёт спутников («Собрать»), а второй не дошёл дольше 3 с — ставим к герою, иначе игра встанет
        if (fs.areGathering()) {
            if (!coop.gatherAt) coop.gatherAt = now();
            else if (now() - coop.gatherAt > 3000) { coopPlace(f); coop.gatherAt = 0; }
        } else coop.gatherAt = 0;
        if (!coop.free) { coop.run = false; coop.target = null; coop.okQ = coop.backQ = 0; return; }
        at.upd.call(f);
        at.skip = true;
        if (f.isMoving()) return;
        const fresh = (q) => q > 0 && frames + 1 - q <= 24;
        if (fresh(coop.backQ)) { coopPlace(f); return; }
        coop.backQ = 0;
        // Ушёл за край экрана (хозяин убежал): бежит к нему сквозь стены, пока не вернётся
        if (!onScreen(f, 0, 1)) { coop.run = true; at.chase.call(f, $gamePlayer); return; }
        coop.run = false;
        if (fresh(coop.okQ)) { coop.okQ = 0; coopAction(f); return; }
        coop.okQ = 0;
        let dir = padDir();
        if (dir) coop.target = null;
        else if (coop.target) { dir = f.findDirectionTo(coop.target.x, coop.target.y); if (!dir) coop.target = null; }
        if (!dir) return;
        if (f.canPass(f.x, f.y, dir) && onScreen(f, dir, 0)) f.moveStraight(dir);
        else { f.setDirection(dir); coop.target = null; }
    }
    // Золотая метка над вторым героем: рисуем в самой игре, поэтому видят оба
    function coopMark(remove) {
        const at = coop.at, sc = SceneManager._scene, list = sc && sc._spriteset && sc._spriteset._characterSprites;
        const spr = !remove && at && Array.isArray(list) ? list.find((s) => s._character === at.f) : null;
        let m = coop.mark;
        if (m && (!spr || m.parent !== spr)) {
            try { if (m.parent) m.parent.removeChild(m); if (m.destroy) m.destroy(); } catch (e) { /* */ }
            coop.mark = m = null;
        }
        if (!spr) return;
        if (!m) {
            const b = new Bitmap(20, 16), g = b.context || b._context;
            g.fillStyle = MARK_COLOR; g.strokeStyle = '#14110c'; g.lineWidth = 2;
            g.beginPath(); g.moveTo(2, 2); g.lineTo(18, 2); g.lineTo(10, 14); g.closePath(); g.stroke(); g.fill();
            if (b._baseTexture && b._baseTexture.update) b._baseTexture.update();
            if (b._setDirty) b._setDirty();
            m = coop.mark = new Sprite(b);
            m.anchor.x = 0.5; m.anchor.y = 1;
            spr.addChild(m);
        }
        m.y = -(spr.patternHeight ? spr.patternHeight() : 48) - 2;
        m.visible = coop.vis && !!at.f.characterName();
    }
    // Хозяину — тихая плашка в нашем слое: в поток гостям она не попадает
    const NOTE_TEXT = { ru: 'Ход гостя', de: 'Gast ist dran', en: "Guest's turn" };
    const NOTE_PAD = { ru: 'Ход второго игрока', de: 'Zweite Person ist dran', en: "Second player's turn" };
    function coopNote(show) {
        if (!show) { if (coop.note) { coop.note.remove(); coop.note = null; } return; }
        if (coop.note) return;
        const n = coop.note = document.createElement('div');
        n.id = '_coop_turn';
        n.setAttribute('role', 'status');
        // Второй герой за вторым геймпадом у компьютера (holder 'host') — не «гость»: свой текст
        const lb = rules.labels || {}, lang = String(navigator.language || 'en').slice(0, 2);
        n.textContent = (rules.holder === 'host' ? lb.turnPad || NOTE_PAD[lang] : lb.turn) || NOTE_TEXT[lang] || NOTE_TEXT.en;
        n.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483000;padding:5px 14px;pointer-events:none;'
            + 'background:var(--mk-plate,rgba(8,7,6,.92));border:1px solid var(--mk-line-window,rgba(232,210,160,.14));border-radius:var(--mk-radius-sm,6px);color:var(--mk-text,#e8dfc8);font:500 13px/1.35 var(--mk-font,system-ui,sans-serif)';
        document.body.appendChild(n);
    }
    // Что гость видит про ход: у него «Ваш ход», когда выбирают за его героев
    const turnFor = (p) => (coopP2(p) && coopCtx() === 'battle' && battleOwner() === 'p2' ? 'you' : '');
    function coopFrame() {
        if (!coop.on) return;
        try {
            pollCouch();
            if (!coopAttach()) return;
            const key = coopCtx() + ':' + battleOwner();
            if (key !== coop.ctxKey) {
                coop.ctxKey = key;
                reroute();
                for (const p of peers.values()) sendStatus(p);
            }
            coopTick();
            coopMark(false);
            coopNote(key === 'battle:p2');
        } catch (e) { fall('error', e); }
    }
    // final — ждать больше нечего: игра так и не загрузилась
    function coopStart(final) {
        const c = coopCaps();
        if (c.ok === null && !final) {
            // «Перезапустить»: рамка шлёт правила сразу, а игра ещё грузится ($plugins не готов) — ждём, а не выключаем режим
            if (!coop.wait) {
                let n = 0;
                coop.wait = setInterval(() => {
                    n++;
                    const k = coopCaps();
                    if (k.ok === null && n < 120 && rules.mode === 'coop' && !coop.dead) return;
                    clearInterval(coop.wait); coop.wait = 0;
                    if (rules.mode === 'coop' && !coop.on && !coop.dead) coopStart(true);
                }, 500);
            }
            return;
        }
        if (c.ok !== true) { fall(c.ok === null ? 'loading' : c.why); return; }
        for (const p of peers.values()) releaseAll(p);
        coop.on = true;
        coop.ctxKey = '';
        hookEngine();
    }
    function coopStop() {
        if (coop.wait) { clearInterval(coop.wait); coop.wait = 0; }
        if (!coop.on && !coop.at) return;
        coop.on = false;
        if (coop.couch) releaseAll(coop.couch);
        coop.couch = null;
        coop.padIdx = -1; coop.padJoined = coop.padMute = false; coop.padKeys = null; coop.padSent = '';
        coopPadNote(false);
        for (const p of peers.values()) releaseAll(p);
        coopDetach(true);
        coopNote(false);
        coop.target = null;
        coop.okQ = coop.backQ = 0;
    }
    // Хозяин сам включил или выключил режим (правила от рамки)
    function coopSync() {
        const want = rules.mode === 'coop' && !coop.dead;
        if (want && !coop.on) coopStart();
        else if (!want && coop.on) coopStop();
    }
    // Ошибка в хуках или игра не подходит: режим выключаем, хозяину — «Вместе» и строка в панели
    function fall(why, err) {
        if (err) { try { console.warn('[Вдвоём]', err); } catch (e) { /* */ } }
        coop.dead = true;
        try { coopStop(); } catch (e) { coop.on = false; }
        if (rules.mode === 'coop') rules = Object.assign({}, rules, { mode: 'together' });
        post({ what: 'coop-off', why: why || 'error' });
    }

    // Наши окна поверх игры: пока они открыты, у гостя — «Хозяин в меню», а клавиши хозяина — этим окнам
    const visible = (sel) => { const el = document.querySelector(sel); return !!(el && el.isConnected && el.getClientRects().length && getComputedStyle(el).display !== 'none'); };
    const oursOpen = () => !!(document.querySelector('#_sys_panel._open') || window.__rpgCheatsOpen || visible('#_rewind') || visible('#_hints') || visible('#_keys'));

    // Хозяин в «По очереди» без управления: его клавиатура, экранные кнопки и геймпад до игры не доходят. Каждый кадр снимаем то,
    // что он зажал, и ставим то, что держат гости, — до Input.update, который считает из этого нажатия. Касания холста гасим
    // раньше движка (захват на window)
    const hooked = () => typeof SceneManager !== 'undefined' && !!SceneManager.updateInputData && !!SceneManager.updateInputData.__tg;
    function hookEngine() {
        if (typeof SceneManager === 'undefined' || !SceneManager.updateInputData || hooked()) return;
        const orig = SceneManager.updateInputData;
        SceneManager.updateInputData = function () {
            coopFrame();
            try {
                const st = Input._currentState, remote = remoteNames();
                if (!hostMayPress() && !oursOpen()) for (const n of Object.keys(st)) if (st[n] && !remote.has(n)) st[n] = false;
                for (const n of remote) st[n] = true;
            } catch (e) { /* */ }
            const r = orig.apply(this, arguments);
            // Отпускаем после кадра: движок успел увидеть нажатие во всех MIN_FRAMES кадрах
            frames++;
            for (let i = later.length - 1; i >= 0; i--) if (due(later[i])) later.splice(i, 1)[0].fn();
            return r;
        };
        SceneManager.updateInputData.__tg = true;
        hookRender();
        if (typeof Input !== 'undefined' && Input._updateGamepadState && !Input._updateGamepadState.__tg) {
            const pad = Input._updateGamepadState;
            // Второй геймпад при «Вдвоём» — у второго героя (pollCouch), движок его не видит (номер — coop.padIdx)
            Input._updateGamepadState = function (gp) {
                if (coop.on && coop.padIdx >= 0 && gp && gp.index === coop.padIdx) return undefined;
                if (!(hostMayPress() || oursOpen())) return undefined;
                // Пока второй геймпад ещё виден движку, помним, какие кнопки он включил (были выключены, стали нажаты)
                const st = coop.on && Input._currentState, cand = st && padPick();
                if (!cand || cand.index !== (gp && gp.index)) return pad.apply(this, arguments);
                const before = { ...st };
                const res = pad.apply(this, arguments);
                for (const n of Object.keys(st)) if (st[n] && !before[n]) coop.padSeen.add(n);
                return res;
            };
            Input._updateGamepadState.__tg = true;
        }
    }
    // Кадр гостям — сразу после отрисовки кадра игры, а не по таймеру захвата: таймер не совпадает с игрой, и на экране гостя игра
    // шла то на 1 кадр, то на 2, то на 4 (замер: 46–56% неровных шагов против 0). Нет хука (чужой движок) или у дорожки нет
    // requestFrame — запасной путь: браузер сам снимает холст по таймеру (captureStream(частота))
    let manual = false, lastGrab = 0;
    // Какие кадры игры отдавать при частоте захвата. Игра рисует 45, 50, 144 кадра — выбрасывать «если прошло меньше 0,8 периода»
    // нельзя: при 50 и потолке 60 так получалось 25 (каждый второй). Копим время (остаток переносится) и берём кадр, который ближе
    // к очередной «точке» сетки захвата: 60 → каждый, 144 → почти каждый 2,4-й, 50 при потолке 30 — три из пяти. Копилка не
    // уходит выше полупериода: игра медленнее потолка отдаёт каждый кадр, долгов не копится
    function makePacer() {
        let last = null, acc = 0;
        return (t, period) => {
            if (last === null) { last = t; return true; }
            const dt = t - last;
            last = t;
            acc += dt;
            if (acc < period - dt / 2) return false;
            acc = Math.min(acc - period, period / 2);
            return true;
        };
    }
    const pace = makePacer();
    // Когда игра рисовала в последний раз и как часто (последние 9 промежутков): по ним понимаем, что игра «встала», а не просто
    // медленная — 20 кадров/с игре нормально, и дублей в кодер ей не нужно
    let lastDraw = 0, idleSent = false;
    const gaps = [];
    const noteDraw = () => {
        const t = now();
        if (lastDraw) { gaps.push(t - lastDraw); if (gaps.length > 9) gaps.shift(); }
        lastDraw = t;
        idleSent = false;
    };
    const drawGap = () => (gaps.length ? [...gaps].sort((a, b) => a - b)[gaps.length >> 1] : 0);
    const send = () => { lastGrab = now(); try { canvasTrack.requestFrame(); } catch (e) { /* дорожка остановлена */ } };
    const grab = () => {
        if (!canvasTrack || !manual || compOn) return;
        kind2d();
        if (pace(now(), 1000 / fps())) send();
    };
    // Холст 2D или WebGL — узнаём один раз, сразу после кадра игры (значит, контекст у холста уже есть и getContext('2d') его не
    // создаёт, а у WebGL-холста отвечает null)
    let is2d = null;
    function kind2d() {
        if (is2d !== null) return;
        const c = canvasOf();
        try { is2d = !!(c && c.getContext('2d')); } catch (e) { is2d = false; }
    }
    // Кадр игры отдаём, только если движок его правда нарисовал. MV: Graphics.render(stage) — после него _rendered (false при
    // пропуске из-за долгой прошлой отрисовки: буфер WebGL мог очиститься, requestFrame снял бы чёрный кадр; без _rendered у
    // старой сборки смотрим _skipCount до вызова); render без сцены ничего не рисует. MZ: Graphics.render нет, Graphics._onTick
    // зовёт _app.render() только когда есть сцена (_canRender) — вешаемся на него, пропусков там нет
    const afterDraw = () => { noteDraw(); drawFrames = frames; if (peers.size) grab(); };
    // true — повесили хук прямо сейчас (в первый раз или на заменённый движком/плагином объект)
    function hookRender() {
        if (typeof Graphics === 'undefined') return false;
        if (typeof Graphics.render === 'function') {
            if (Graphics.render.__tg) return false;
            const orig = Graphics.render;
            Graphics.render = function (stage) {
                const skipped = this._skipCount > 0;
                const r = orig.apply(this, arguments);
                const drawn = typeof this._rendered === 'boolean' ? this._rendered : !skipped;
                if (drawn && !(arguments.length && !stage)) afterDraw();
                return r;
            };
            Graphics.render.__tg = true;
            return true;
        } else if (Graphics._app && typeof Graphics._app.render === 'function' && !Graphics._app.render.__tg) {
            const app = Graphics._app, orig = app.render;
            app.render = function () { const r = orig.apply(this, arguments); afterDraw(); return r; };
            app.render.__tg = true;
            return true;
        }
        return false;
    }
    // Страж хука: плагин мог подменить Graphics._onTick так, что _app.render не зовётся (кадры тогда не просит никто, гость видел бы
    // застывшую картинку), или пересоздать Graphics._app после нашего хука. Новый объект — вешаем хук заново и даём ему 2 с; игра
    // идёт (сцена запущена, кадров логики набралось), а отрисовки нет 2 с — дорожку переводим на захват по таймеру
    // браузера (replaceTrack на каждом госте) и больше к ручному режиму не возвращаемся. Скрытая вкладка/пауза логику не крутят —
    // ложно не сработает
    let renderBroken = false, manualSince = 0, drawFrames = 0, seenFrames = 0, runSince = 0;
    function checkRender() {
        if (!canvasTrack || !manual || compOn || renderBroken || !peers.size) return;
        const t = now();
        if (hookRender()) { manualSince = t; drawFrames = frames; return; }
        // Логика игры идёт без остановок не меньше 2 с (после паузы вкладки отсчёт заново)
        // Пока сцена грузится (картинки, карта), движок Graphics.render не зовёт — это не поломка хука, отсчёт идёт заново
        let started = true;
        try { if (typeof SceneManager !== 'undefined' && SceneManager.isCurrentSceneStarted) started = !!SceneManager.isCurrentSceneStarted(); } catch (e) { /* */ }
        if (frames === seenFrames || !started) runSince = 0; else { if (!runSince) runSince = t; seenFrames = frames; }
        if (!runSince || t - runSince < 2000 || t - Math.max(lastDraw, manualSince) < 2000 || frames - drawFrames < 30) return;
        renderBroken = true;
        const canvas = canvasOf();
        if (!canvas) return;
        try { console.warn('[Вместе] игра не просит отрисовку у хука — кадры гостям по таймеру'); } catch (e) { /* */ }
        const old = canvasTrack;
        canvasTrack = canvas.captureStream(timerFps()).getVideoTracks()[0];
        canvasTrack.contentHint = 'detail';
        manual = false;
        if (!compOn) for (const p of peers.values()) if (p.video) p.video.replaceTrack(canvasTrack).catch(() => {});
        try { old.stop(); } catch (e) { /* */ }
    }
    const renderHooked = () => typeof Graphics !== 'undefined' && !!(
        (typeof Graphics.render === 'function' && Graphics.render.__tg) || (Graphics._app && Graphics._app.render && Graphics._app.render.__tg));
    // Игра стоит и не рисует — 2D-холст гостям всё равно идёт с частотой захвата (холст держит кадр). У WebGL без
    // preserveDrawingBuffer после показа буфер пуст: requestFrame вне отрисовки снял бы чёрный кадр. Там гостю остаётся последний
    // настоящий кадр (и плашка «встала»/«свернул», если игра не рисует из-за этого) — лучше, чем чёрные вспышки
    // «Встала» — не рисовала дольше max(150 мс, 3 обычных промежутков игры): медленная игра (20 к/с) дублей не получает. Первый
    // кадр — сразу, как встала, дальше не чаще раза в секунду: кодеру хватает, чтобы гость видел живую связь
    const idleGrab = () => {
        if (!canvasTrack || !manual || !is2d || compOn) return;
        const t = now();
        if (t - lastDraw <= Math.max(150, 3 * drawGap())) return;
        if (idleSent && t - lastGrab < 1000) return;
        idleSent = true;
        send();
    };

    // Без движка (страница ещё грузится) — кадры считаем сами, чтобы отложенные отпускания не висели. Только пока есть гости
    let ticking = false;
    function tick() {
        if (!peers.size && !later.length) { ticking = false; return; }
        if (!hooked()) {
            frames++;
            for (let i = later.length - 1; i >= 0; i--) if (due(later[i])) later.splice(i, 1)[0].fn();
            hookEngine();
        }
        requestAnimationFrame(tick);
    }
    const OUR_UI = '#_sys_menu_container, #_mob_ctrl, #_fps_monitor, #_spike_panel, #_cheats, #_panic, #_rewind, #_hints, #_keys, #_game_note, #_near, #_trade, #_trade_card, #_map_note';
    const GAME_CONTROLS = 'button, input, textarea, select, a[href], label, [contenteditable="true"]';
    function guardHost(e) {
        if (e.__tg || !e.isTrusted || hostMayPress() || oursOpen() || (!peers.size && !coop.couch)) return;
        // «Рядом» и окно передачи открыты поверх игры — Escape закрывает их, а не игру
        if (e.key === 'Escape' && window.__rpgPanel && window.__rpgPanel.top()) return;
        const t = e.target;
        if (t && t.closest && (t.closest(OUR_UI) || t.closest(GAME_CONTROLS))) return;
        if (e.type.startsWith('key')) {
            if (!nameOf(e.keyCode)) return;   // не клавиша игры (наши P, H, Backspace…) — пусть идёт
        }
        e.stopImmediatePropagation();
        if (e.cancelable && e.type !== 'wheel') e.preventDefault();
    }
    // «Вдвоём»: хозяин и второй герой жмут «дальше» почти вместе — второе нажатие за 250 мс не пускаем (первое запоминаем). И повторы
    // клавиши в бою (держал до смены хода) не должны сработать как новое нажатие
    function hostDebounce(e) {
        if (e.__tg || !e.isTrusted || !coop.on || oursOpen()) return;
        const key = e.type === 'keydown';
        if (key && e.repeat) {
            if (nameOf(e.keyCode) && coopCtx() === 'battle') e.stopImmediatePropagation();
            return;
        }
        if (key ? !OK_KCS.includes(e.keyCode) : !['mousedown', 'touchstart'].includes(e.type)) return;
        if (coopCtx() !== 'msg') return;
        const t = now();
        if (t - coop.p2Ok < DEBOUNCE_MS) { e.stopImmediatePropagation(); if (e.cancelable) e.preventDefault(); return; }
        coop.hostOk = t;
    }
    for (const type of ['keydown', 'mousedown', 'touchstart']) window.addEventListener(type, hostDebounce, { capture: true, passive: false });
    for (const type of ['keydown', 'keyup', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'wheel']) {
        window.addEventListener(type, guardHost, { capture: true, passive: false });
    }

    // ---- Картинка и звук ----
    const canvasOf = () => (typeof Graphics !== 'undefined' && Graphics._canvas) || document.querySelector('canvas');
    // Частота захвата — по гостям: 60 только если есть гость напрямую (через посредника кодер всё равно режет до 30, а лишние кадры —
    // работа хозяину впустую). Считается на лету: вошёл гость, вышел, сменился путь связи — следующий кадр уже по новой.
    // Телефон-хозяин по умолчанию тоже 30 (60 кадров кодирует и греет его вдвое): 60 — если владелец сам включил переключатель
    const phoneHost = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const want60 = () => !!cfg.fps60 && (!phoneHost || !!cfg.fps60Set);
    // Путь связи гостя узнаём по статистике (раз в 2 с): пока не знаем (p.relay === null) — считаем посредником, 30; после первой
    // статистики «напрямую» поднимаем. Гости напрямую и через посредника вместе: снимаем по лучшему (60), кодер у гостя через
    // посредника сам режет до 30 (maxFramerate) — захват один на всех, лишние кадры ему не вредят
    const peerFps = (p) => (want60() && p.relay === false ? 60 : 30);
    const fps = () => {
        let f = peers.size ? 30 : want60() ? 60 : 30;
        for (const p of peers.values()) f = Math.max(f, peerFps(p));
        return f;
    };
    // Запасной путь (таймер браузера) частоту на лету не меняет, и путь гостя при старте неизвестен: 60, если разрешено и не все
    // известные гости через посредника (кодер им всё равно режет до 30)
    const timerFps = () => (want60() && (!peers.size || [...peers.values()].some((p) => p.relay !== true)) ? 60 : 30);
    function tracks() {
        if (!canvasTrack) {
            const canvas = canvasOf();
            if (!canvas || !canvas.captureStream) throw new Error('no-canvas');
            // 0 — кадр берём сами (grab), если браузер умеет requestFrame и мы поймали отрисовку игры; нет — по таймеру захвата
            hookRender();   // MZ: _app мог появиться позже хука движка
            canvasTrack = renderHooked() && !renderBroken ? canvas.captureStream(0).getVideoTracks()[0] : null;
            manual = !!(canvasTrack && canvasTrack.requestFrame);
            manualSince = now();
            drawFrames = frames;
            if (!manual) { if (canvasTrack) canvasTrack.stop(); canvasTrack = canvas.captureStream(timerFps()).getVideoTracks()[0]; }
            // Текст должен остаться резким: кадр не уменьшать, лучше реже. И сжатие так вчетверо дешевле (прототип)
            canvasTrack.contentHint = 'detail';
        }
        if (!audioTrack) {
            // Весь звук MV/MZ идёт через WebAudio._masterGainNode → destination: добавляем второй выход, гостям
            ctx = (typeof WebAudio !== 'undefined' && WebAudio._context) || null;
            if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ctx = null; } }
            if (ctx) {
                dest = ctx.createMediaStreamDestination();
                audioTrack = dest.stream.getAudioTracks()[0] || null;
                hookMedia();
            }
        }
        wire(true);
        return [canvasTrack, audioTrack].filter(Boolean);
    }
    // Второй выход звука (WebAudio._masterGainNode → гостям): без гостей его снимаем, первый гость ставит снова
    let wired = false;
    function wire(on) {
        const master = typeof WebAudio !== 'undefined' && WebAudio._masterGainNode;
        if (!master || !dest || wired === on) return;
        try { if (on) master.connect(dest); else master.disconnect(dest); wired = on; } catch (e) { /* */ }
    }
    // Звук HTML5 (плагины с new Audio(), звук роликов): при первом запуске — через WebAudio, в колонки и гостям. Один раз и
    // навсегда (так устроен браузер), но звучит так же. Только свои файлы: чужой адрес CSP игры и так не пустит
    const routed = new WeakSet();
    function route(el) {
        if (!ctx || !dest || routed.has(el)) return;
        routed.add(el);
        try {
            const src = ctx.createMediaElementSource(el);
            src.connect(ctx.destination);
            src.connect(dest);
        } catch (e) { /* у элемента уже есть свой источник (его завёл плагин) — звук остаётся только у хозяина */ }
    }
    function hookMedia() {
        const proto = HTMLMediaElement.prototype;
        if (proto.play.__tg) return;
        const play = proto.play;
        proto.play = function () { route(this); return play.apply(this, arguments); };
        proto.play.__tg = true;
        document.querySelectorAll('audio, video').forEach((el) => { if (!el.paused) route(el); });
    }

    // Ролик движка (Graphics._video у MV, Video._element у MZ) и видео плагинов — отдельный элемент поверх холста, в захват холста он
    // не попадает. Пока он идёт, гостям уходит холст-склейка: кадр игры и поверх него кадр ролика там, где он на экране. Safari не
    // умеет video.captureStream, так что путь один для всех
    let comp = null, compOn = false;
    const playingVideo = () => [...document.querySelectorAll('video')].find((v) => !v.paused && !v.ended && v.videoWidth && v.getClientRects().length);
    function compose() {
        if (!compOn) return;
        const canvas = canvasOf(), v = playingVideo();
        if (canvas && comp) {
            const g = comp.getContext('2d');
            if (comp.width !== canvas.width || comp.height !== canvas.height) { comp.width = canvas.width; comp.height = canvas.height; }
            g.fillStyle = '#000';
            g.fillRect(0, 0, comp.width, comp.height);
            try { g.drawImage(canvas, 0, 0, comp.width, comp.height); } catch (e) { /* */ }
            if (v) {
                const c = canvas.getBoundingClientRect(), r = v.getBoundingClientRect();
                const sx = comp.width / (c.width || 1), sy = comp.height / (c.height || 1);
                try { g.drawImage(v, (r.left - c.left) * sx, (r.top - c.top) * sy, r.width * sx, r.height * sy); } catch (e) { /* */ }
            }
        }
        if (compTrack && compTrack.requestFrame) { try { compTrack.requestFrame(); } catch (e) { /* */ } }
        requestAnimationFrame(compose);
    }
    function setMovie(on) {
        if (on === compOn) return;
        compOn = on;
        if (on) {
            comp = comp || document.createElement('canvas');
            if (!compTrack) {
                compTrack = comp.captureStream(0).getVideoTracks()[0];
                if (!compTrack.requestFrame) { compTrack.stop(); compTrack = comp.captureStream(fps()).getVideoTracks()[0]; }
                compTrack.contentHint = 'motion';
            }
            requestAnimationFrame(compose);
        }
        for (const p of peers.values()) if (p.video) p.video.replaceTrack(on ? compTrack : canvasTrack).catch(() => {});
    }

    // Opus стерео и 128 кбит/с: без этого Chrome шлёт моно
    const stereo = (sdp) => {
        const m = sdp.match(/a=rtpmap:(\d+) opus\/48000\/2/i);
        return m ? sdp.replace(new RegExp(`a=fmtp:${m[1]} (.*)`), (line, p) => (/stereo=1/.test(p) ? line : `a=fmtp:${m[1]} ${p};stereo=1;sprop-stereo=1;maxaveragebitrate=128000`)) : sdp;
    };
    // Потолок: дома 8 Мбит/с, через сервер-посредник 1,5 (его канал общий); кадр не больше 720p
    async function tune(p) {
        if (!p.video) return;
        const params = p.video.getParameters();
        // Дома лучше резкий кадр, через посредника — ровная частота кадров (канал узкий, рывки хуже мутного текста)
        params.degradationPreference = p.relay !== false ? 'maintain-framerate' : 'maintain-resolution';
        const canvas = canvasOf();
        const scale = canvas ? Math.max(1, canvas.width / 1280, canvas.height / 720) : 1;
        if (params.encodings && params.encodings[0]) {
            // Выше потолок дома — короче рывок на опорном кадре: отправка выровнена по скорости около 2,5 потолка
            params.encodings[0].maxBitrate = p.relay !== false ? 1.5e6 : 8e6;
            params.encodings[0].maxFramerate = peerFps(p);
            params.encodings[0].scaleResolutionDownBy = scale;
        }
        await p.video.setParameters(params).catch(() => {});
    }

    // ---- Гости ----
    async function addPeer(id, same) {
        dropPeer(id, true);
        hookEngine();
        const pc = new RTCPeerConnection({ iceServers: Array.isArray(cfg.ice) ? cfg.ice : [] });
        // born/local/remote/auth — по ним видно, почему связь не поднялась (whyOf): какие дороги нашлись у нас и у гостя
        const p = { id, pc, dc: null, video: null, held: new Map(), route: new Map(), touchRoute: '', same: !!same, relay: null, q: '', n: 0, moves: 0, seq: 0, win: 0, last: now(), chain: Promise.resolve(), touch: null, born: now(), local: new Set(), remote: new Set(), auth: false };
        peers.set(id, p);
        wake();
        const list = tracks();
        // Звук и картинка — в разных потоках: в одном браузер гостя подгоняет картинку под звук, и через 10–20 с задержка росла
        // с ~20 до ~60 мс. Гость собирает их для <video> сам; точный синхрон губ в игре не нужен
        const streams = { video: new MediaStream(), audio: new MediaStream() };
        for (const t of list) {
            const sender = pc.addTrack(t, streams[t.kind] || streams.video);
            if (t.kind === 'video') p.video = sender;
        }
        if (compOn && p.video) p.video.replaceTrack(compTrack).catch(() => {});
        const dc = p.dc = pc.createDataChannel('input', { ordered: true });
        dc.onmessage = (e) => onInput(p, e.data, true);
        dc.onopen = () => sendStatus(p, true);
        // Нажатия клавиш и движение пальца — по второму каналу без порядка и с жизнью пакета 150 мс: потерянный пакет не держит за
        // собой следующие (на Wi-Fi это и был «input lag»). Порядок восстанавливает номер сообщения, потерянное — сверка «что
        // зажато». Касание и отпускание пальца идут по первому, надёжному: потерянное «отпустил» оставило бы касание у хозяина
        const fast = pc.createDataChannel('fast', { ordered: false, maxPacketLifeTime: 150 });
        fast.onmessage = (e) => onInput(p, e.data);
        pc.onicecandidate = (e) => {
            if (e.candidate) p.local.add(typeOf(e.candidate));
            post({ what: 'signal', to: id, data: { candidate: e.candidate ? e.candidate.toJSON() : null } });
        };
        // Посредник отказал во входе (401) — отдельная причина
        pc.onicecandidateerror = (e) => { if (e.errorCode === 401) p.auth = true; };
        pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'closed' || pc.connectionState === 'failed') {
                releaseAll(p);
                post(pc.connectionState === 'failed' ? { what: 'quality', peer: id, q: 'failed', why: whyOf(p) } : { what: 'quality', peer: id, q: 'closed' });
            }
        };
        await pc.setLocalDescription(await pc.createOffer());
        post({ what: 'signal', to: id, data: { sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } } });
    }
    // Тип кандидата (host | srflx | relay) по строке: поле .type есть не у всех браузеров
    function typeOf(c) {
        const m = / typ (\w+)/.exec((c && c.candidate) || '');
        return m ? m[1] : '';
    }
    // Почему нет дороги к гостю. То же правило, что pathWhy в frontend/src/pathCheck.js (у страницы игры модулей нет, поэтому здесь
    // копия): меняя одно, меняй и другое. relay — посредник вообще есть в списке; down — владелец его задал, но вход не выдан
    function whyOf(p) {
        const relay = (Array.isArray(cfg.ice) ? cfg.ice : []).some((s) => [].concat((s && s.urls) || []).some((u) => /^turns?:/i.test(u)));
        if (!relay) return cfg.down ? 'down' : 'none';
        if (p.auth) return 'auth';
        if (!p.local.has('relay')) return 'here';
        if (!p.remote.has('relay')) return 'there';
        return 'unknown';
    }
    // again — тот же гость заводится заново («Подключиться снова»): захват и таймеры не снимаем
    function dropPeer(id, again) {
        const p = peers.get(id);
        if (!p) return;
        peers.delete(id);
        releaseAll(p);
        try { p.pc.close(); } catch (e) { /* */ }
        if (!again) sleep();
    }
    // Таймеры, подсчёт кадров, захват холста и звук гостям — только пока есть гости: после последнего ничего не крутится
    let timers = [];
    function wake() {
        if (!ticking) { ticking = true; requestAnimationFrame(tick); }
        if (!timers.length) timers = [setInterval(dropStale, 250), setInterval(checkQuality, 2000), setInterval(checkStatus, 250), setInterval(idleGrab, 25)];
    }
    function sleep() {
        if (peers.size) return;
        for (const t of timers) clearInterval(t);
        timers = [];
        setMovie(false);
        for (const t of [canvasTrack, compTrack]) if (t) t.stop();
        canvasTrack = compTrack = null;
        manual = false;
        is2d = null;
        lastDraw = 0;
        gaps.length = 0;
        wire(false);
    }
    // Ответ и адреса гостя — по очереди: адрес, пришедший раньше ответа, иначе потерялся бы
    function onSignal(id, data) {
        const p = peers.get(id);
        if (!p || !data || typeof data !== 'object') return;
        p.chain = p.chain.then(async () => {
            if (data.sdp && data.sdp.type === 'answer' && typeof data.sdp.sdp === 'string') {
                await p.pc.setRemoteDescription({ type: 'answer', sdp: stereo(data.sdp.sdp) });
                await tune(p);
            } else if ('candidate' in data && data.candidate && typeof data.candidate === 'object') {
                p.remote.add(typeOf(data.candidate));
                await p.pc.addIceCandidate(data.candidate).catch(() => {});
            }
        }).catch(() => {});
    }

    // Нажатия гостя: только по белому списку. Движения пальца считаются отдельно (не чаще 60 в секунду): раньше они съедали общий
    // лимит, и нажатия клавиш, пришедшие следом, терялись
    function onInput(p, raw, reliable) {
        if (typeof raw !== 'string' || raw.length > 512) return;
        const t = now();
        if (t - p.win > 1000) { p.win = t; p.n = 0; p.moves = 0; }
        let m;
        try { m = JSON.parse(raw); } catch (e) { return; }
        if (!m || typeof m !== 'object') return;
        if (m.t === 'move' ? ++p.moves > 60 : ++p.n > 240) return;
        // Номер сообщения: по двум каналам и без порядка старое не должно перебить новое (отпущенная клавиша — ожить). Надёжный
        // канал доходит всегда, его не отбрасываем, но номер он продвигает: опоздавшее быстрое сообщение старее него
        if (Number.isInteger(m.n)) {
            if (!reliable && m.n <= p.seq) return;
            if (m.n > p.seq) p.seq = m.n;
        }
        p.last = t;
        // Раз в 250 мс гость шлёт, что у него зажато и держит ли он палец: отпускание, которое потерялось, — отпускаем, потерянное
        // нажатие — нажимаем (палец только отпускаем: без точки его не поставить, до следующего касания гость его переставит)
        if (Array.isArray(m.held)) {
            for (const kc of [...p.held.keys()]) if (!m.held.includes(kc)) lift(p, kc);
            if (p.touch && m.touching === false) touch('up', p.touch[0], p.touch[1], p);
            if (Number.isInteger(m.n) && mayPress(p)) for (const kc of m.held.slice(0, 16)) if (Number.isInteger(kc) && KEYS[kc]) pressKey(p, kc);
            return;
        }
        if (!mayPress(p)) return;
        if (Number.isInteger(m.k) && KEYS[m.k]) {
            if (m.d) pressKey(p, m.k);
            else lift(p, m.k);
        } else if (['down', 'move', 'up'].includes(m.t) && typeof m.x === 'number' && typeof m.y === 'number' && isFinite(m.x) && isFinite(m.y)) {
            touch(m.t, m.x, m.y, p);
        }
    }
    function pressKey(p, kc) {
        // Во «Вдвоём» Esc/X второго на карте — «встать рядом с героем» (route 'pad'), меню он и так не откроет
        if (!coopP2(p) && noMenuFor(p) && MENU_NAMES.includes(nameOf(kc)) && onFreeMap()) return;
        press(p, kc);
    }
    // Гость пропал (сеть, вкладка уснула) — его клавиш не держим: герой не должен уйти сам. И раз в 2 с — как идёт связь
    function dropStale() { for (const p of peers.values()) if ((p.held.size || p.touch) && now() - p.last > 1000) releaseAll(p); }
    async function checkQuality() {
        for (const p of peers.values()) {
            let q = 'ok', relay = false, known = false;
            // since — когда последний раз видели связь: 25 с ждём от неё, а не от рождения гостя (час играл и моргнул — не «дороги нет»)
            if (p.pc.connectionState === 'connected') p.since = now();
            try {
                const stats = await p.pc.getStats();
                let pair = null, rtt = 0, lost = 0, limited = '';
                stats.forEach((s) => {
                    if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
                    if (s.type === 'remote-inbound-rtp' && s.kind === 'video') lost = s.fractionLost || 0;
                    if (s.type === 'outbound-rtp' && s.kind === 'video') limited = s.qualityLimitationReason || '';
                });
                if (!pair) stats.forEach((s) => { if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') pair = s; });
                if (pair) {
                    known = true;
                    rtt = pair.currentRoundTripTime || 0;
                    const l = stats.get(pair.localCandidateId), r = stats.get(pair.remoteCandidateId);
                    relay = (l && l.candidateType === 'relay') || (r && r.candidateType === 'relay');
                }
                q = relay ? 'relay' : rtt > 0.25 || lost > 0.05 || limited === 'bandwidth' ? 'weak' : 'ok';
                if (!pair) q = p.pc.connectionState;
                // Дорога не нашлась за 25 с: «подключается» без конца гостю не нужно — говорим, почему
                if (!pair && q !== 'connected' && now() - (p.since || p.born) > 25000) q = 'failed';
            } catch (e) { q = p.pc.connectionState; }
            if (known && relay !== p.relay) { p.relay = relay; tune(p); }
            if (q !== p.q) { p.q = q; post(q === 'failed' ? { what: 'quality', peer: p.id, q, why: whyOf(p) } : { what: 'quality', peer: p.id, q }); }
        }
    }

    // ---- Состояние для гостей: вместо застывшего кадра — плашка ----
    function current() {
        if (ended) return 'ended';
        let stopped = false;
        try { stopped = typeof SceneManager !== 'undefined' && SceneManager._stopped === true; } catch (e) { /* */ }
        try { if (!stopped && typeof Graphics !== 'undefined' && Graphics._app && Graphics._app.ticker) stopped = Graphics._app.ticker.started === false; } catch (e) { /* */ }
        if (stopped) return 'crashed';
        if (window.__rpgPanic && window.__rpgPanic.isOn()) return 'paused';
        if (document.hidden) return 'hidden';
        if (oursOpen()) return 'menu';
        return 'live';
    }
    function sendStatus(p, force) {
        if (p.dc && p.dc.readyState === 'open') {
            const body = { st: force ? current() : status };
            // Во «Вдвоём» гостю — чей сейчас ход в бою
            if (coop.on) body.coop = turnFor(p);
            try { p.dc.send(JSON.stringify(body)); } catch (e) { /* */ }
        }
    }
    function checkStatus() {
        const st = current();
        // «Скрыть» (H) у хозяина — гостям чёрный кадр, а не сцена
        if (canvasTrack) canvasTrack.enabled = st !== 'paused';
        if (compTrack) compTrack.enabled = st !== 'paused';
        setMovie(!!peers.size && !!playingVideo());
        checkRender();
        if (st !== status || now() - statusSent > 2000) {
            status = st;
            statusSent = now();
            for (const p of peers.values()) sendStatus(p);
        }
    }
    // Свёрнутая вкладка таймеры замедляет — о том, что свернули, говорим сразу
    document.addEventListener('visibilitychange', () => { if (peers.size) checkStatus(); });

    function end() {
        ended = true;
        status = 'ended';
        // Комната кончилась — «Вдвоём» тоже: второй возвращается в цепочку спутников
        coopStop();
        rules = Object.assign({}, rules, { mode: 'together', holder: 'host' });
        for (const p of peers.values()) sendStatus(p);
        // Сообщение должно успеть уйти, потом рвём связь
        setTimeout(() => {
            for (const id of [...peers.keys()]) dropPeer(id);
            setMovie(false);
        }, 300);
    }

    // Знакомство и правила — только от рамки
    function take(m) {
        if (!m || m.type !== 'rpg:tg') return;
        if (m.what === 'config') {
            cfg = { ice: Array.isArray(m.ice) ? m.ice.slice(0, 6) : [], down: !!m.down, fps60: !!m.fps60, fps60Set: !!m.fps60Set };
            ended = false;
            // Новый вход посредника (раз в полсрока или после правки в настройках) — живым связям, иначе его срок истечёт под ними
            for (const p of peers.values()) {
                try { p.pc.setConfiguration(Object.assign(p.pc.getConfiguration(), { iceServers: cfg.ice })); } catch (e) { /* старый браузер — новый вход возьмёт следующее соединение */ }
            }
            // Переключатель «60 кадров» сменился на лету — потолки кодера у всех гостей пересчитываем сразу
            for (const p of peers.values()) tune(p);
        } else if (m.what === 'rules') {
            const mode = ['together', 'turns', 'watch', 'coop'].includes(m.mode) ? m.mode : 'together';
            const labels = m.labels && typeof m.labels === 'object' ? { turn: String(m.labels.turn || '').slice(0, 40), turnPad: String(m.labels.turnPad || '').slice(0, 40) } : rules.labels;
            // Режим уже сломался в этой игре — рамка ещё не успела вернуть «Вместе»: гостей пока слышно как в «Вместе»
            rules = { mode: mode === 'coop' && coop.dead ? 'together' : mode, holder: typeof m.holder === 'string' ? m.holder : 'host', guestMenu: !!m.guestMenu, labels };
            if (mode !== 'coop') coop.dead = false;
            coopSync();
            // Управление ушло от гостя — его зажатое отпускаем
            for (const p of peers.values()) if (!mayPress(p)) releaseAll(p);
        } else if (m.what === 'caps?') {
            postCaps(true);
        } else if (m.what === 'peer' && typeof m.peer === 'string') {
            ended = false;
            addPeer(m.peer, m.same).catch((err) => post({ what: 'quality', peer: m.peer, q: 'failed', error: String((err && err.message) || err).slice(0, 80) }));
        } else if (m.what === 'signal' && typeof m.from === 'string') onSignal(m.from, m.data);
        else if (m.what === 'left' && typeof m.peer === 'string') dropPeer(m.peer);
        else if (m.what === 'end') end();
    }
    window.addEventListener('message', (e) => { if (e.source === window.parent && e.data && e.data.type === 'rpg:tg') take(e.data); });
    // mayPress — можно ли сейчас хозяину: кнопки ответов (rpg-fixes, setupAnswers) зовут окно игры сами, мимо клавиш и guardHost
    window.__rpgTogether = { take, peers: () => peers.size, status: () => status, mayPress: () => hostMayPress() || (!peers.size && !coop.couch) };
    // Для проверок (tests/…/togetherHost.test.js): внутренности наружу только если тест попросил до загрузки файла
    if (window.__rpgTogetherTest) window.__rpgTogetherTest.api = { peers, onInput, makePacer, tracks, fps, whyOf, cfg: () => cfg, checkQuality, rules: () => rules, setStatus: (v) => { status = v; }, idleGrab, grab, checkRender, frames: () => frames, coop, coopCaps, coopCtx, battleOwner, coopFrame, padKeys };
    // Что пришло от рамки, пока файл грузился (rpg-fixes, setupTogether), — по порядку и до любого нового сообщения
    const queued = window.__rpgTgQueue || [];
    window.__rpgTgQueue = null;
    queued.forEach(take);
})();
