// «Призраки» в игре (MV и MZ): другие люди библиотеки на этой же карте этой же игры — полупрозрачные герои с ником. У каждого своя
// игра и свой сейв, это только картинка. Грузит rpg-fixes.js (setupGhosts), когда человек включил призраков: игре, где они
// выключены, этот файл ничего не стоит.
//
// Связь: игра ⇄ рамка библиотеки (postMessage rpg:gh) ⇄ сокет (frontend/src/ghosts.js, api/src/routes/ghosts.js).
// Призрак — не событие и не спутник: его нет ни в $gameMap, ни в $gamePlayer, поэтому он не попадает в сейв, не загораживает
// дорогу, не запускает события и не виден плагинам, которые перебирают события. Это Game_Character со своим update() и свой
// Sprite_Character в тайловой карте. Любая ошибка — в try/catch; три ошибки подряд — призраки в этой игре выключаются
//
// «Рядом» (панель из ⚙ на компьютере, кнопка рядом с ⚙ на телефоне): шары, десять готовых фраз, список людей этой игры и передача
// предмета. Фраза идёт по сети номером — текст каждый читает на своём языке. Список людей (gh:roster) без названий мест: только
// «рядом, N шагов», «на другой карте» или «в меню или на титуле». Что человек делает (бой, сцена, меню, нет на месте), приходит
// кодом 0–5 в поле a и рисуется значком у ника
//
// Записки на карте: вкладка «Записка» в «Рядом», золотой знак на клетке (в четырёх клетках от героя) и карточка рядом с ним. Шаблон и
// слово — номерами, без своего текста; ходят по HTTP на сервер игр, не по сокету. Следуют правилам призраков: слой выключен, игра
// скрыта или нажата H — записок нет, ни увидеть, ни оставить
(function () {
    'use strict';
    if (window.__rpgGhosts || window.parent === window) return;

    const G = window.__rpgGhosts = {
        on: true,            // файл грузят, только когда включено
        broken: false,
        peers: new Map(),    // номер → { id, name, x, y, pts, at, ivs, lag, walkT, d, a, c, i }: x, y — где рисуем, pts — пришедшие точки пути (см. «Как идёт чужой призрак»)
        fp: '',              // комната, в которую вошли (версия сборки, карта, размер, набор тайлов)
        sent: null,          // последнее отправленное состояние — шлём только изменения
        last: 0,
        sentAt: 0,           // когда отправили последнее состояние: стоим — повторяем раз в секунду, чтобы сервер не потерял конечную клетку
        rejoin: true,
        errors: 0,
        balloon: 'wait',     // лист шаров игры: 'wait' — проверяем, 'ok', 'error' — шаров в игре нет
        emoteAt: -Infinity,  // когда сами показали шар в последний раз (performance.now(): сразу после загрузки он меньше двух секунд)
        roster: [],          // кто ещё в этой игре: { k, name, w: 'h' | 'm' | 't', id } (см. setRoster)
        seenK: new Set(),    // кого уже объявляли плашкой «тоже в этой игре» — по ключу и по нику; живёт, пока открыта игра
        seenN: new Set(),
        joinQ: [],           // кого ещё объявить: { k, name, at }
    };
    const SEND_MS = 100;           // не чаще 10 раз в секунду
    const REPEAT_MS = 1000;        // стоим на месте — повторяем состояние: сервер мог отбросить последнее из-за предела частоты
    const OPACITY = 150;           // призрак; занятый (сцена, меню) — бледнее
    const OPACITY_AWAY = 70;
    const EMOTE_MS = 2000;         // свою эмоцию — не чаще раза в 2 с (сервер держит тот же предел)
    const EMOTE_PEER_MS = 1500;    // и чужую показываем не чаще: подделанный клиент не завалит экран шарами
    const BALLOONS = 10;
    const BALLOON_FRAME = 4;       // кадр листа, где шар виден целиком (в игре шар проходит кадры 0–7)
    const SNAP = 3;                // дальше трёх клеток — ставим сразу, а не тянем через всю карту
    // Задержка показа чужого пути (см. «Как идёт чужой призрак»): самый длинный из последних промежутков между точками и запас
    const LAG_MIN = 120, LAG_MAX = 300, LAG_PAD = 20;
    const KEEP_PTS = 20;           // точек на призрака: вкладка в фоне кадров не рисует, а точки идут
    // Сеть замолчала и отдала точки разом: разводим их хотя бы на CATCH_MS (игра шлёт раз в 100–120 мс — призрак догоняет в 1,4–1,7
    // раза быстрее героя, а не перескакивает). Отстал бы больше чем на CATCH_MAX — ставим на последнюю: догонять пришлось бы секунды
    const CATCH_MS = 70, CATCH_MAX = 400;
    const send = (m) => { try { window.parent.postMessage({ type: 'rpg:gh', ...m }, '*'); } catch (e) { /* рамки нет */ } };

    const engineOk = () => typeof Utils !== 'undefined' && (Utils.RPGMAKER_NAME === 'MV' || Utils.RPGMAKER_NAME === 'MZ')
        && typeof Scene_Map !== 'undefined' && typeof Spriteset_Map !== 'undefined' && typeof Game_Character !== 'undefined'
        && typeof Sprite_Character !== 'undefined' && typeof Sprite !== 'undefined' && typeof Bitmap !== 'undefined' && typeof SceneManager !== 'undefined';
    const onMap = () => SceneManager._scene instanceof Scene_Map;

    // Три ошибки — выключаем в этой игре: лучше без призраков, чем с упавшей игрой
    function fail(e) {
        G.errors++;
        try { console.warn('[Призраки]', e && e.message, e && e.stack ? String(e.stack).split('\n').slice(1, 3).join(' | ') : ''); } catch (x) { /* консоли нет */ }
        if (G.errors >= 3) shutdown(true);
    }

    function shutdown(broken) {
        G.on = false;
        if (broken) G.broken = true;
        G.peers.clear();
        clearPlates();
        closeNear();
        notesReset();
        send({ what: 'leave' });
        if (broken) send({ what: 'broken' });
    }

    // ---- Что говорим о себе ----
    // Отпечаток карты: у двух людей он совпадает, только если у них одна сборка игры и одна и та же карта. Тайлы — из $dataMap, а
    // не из $gameMap: команда «Сменить тайлы» меняет второе
    function fpOf() {
        if (!$dataMap || !$gameMap || !$gameMap.mapId()) return '';
        // Карта с зацикленным краем: клетка за краем — та же, что с другой стороны, и призрак прыгал бы через всю карту. Пока не поддерживается
        if ((typeof $gameMap.isLoopHorizontal === 'function' && $gameMap.isLoopHorizontal()) || (typeof $gameMap.isLoopVertical === 'function' && $gameMap.isLoopVertical())) return '';
        return `${Number($dataSystem && $dataSystem.versionId) || 0}:${$gameMap.mapId()}:${$dataMap.width}x${$dataMap.height}x${$dataMap.tilesetId}`;
    }
    function localState(code) {
        const p = $gamePlayer;
        // В лодке или на корабле лидера не видно: рисуем то, что видит сам игрок
        const who = p.isInVehicle() && p.vehicle() && p.vehicle().characterName() ? p.vehicle() : p;
        return {
            x: p._realX, y: p._realY, d: p.direction(), m: p.isMoving() ? 1 : 0, a: code || 0,
            c: p.isTransparent() ? '' : who.characterName() || '', i: who.characterIndex() || 0,
        };
    }
    const keyOf = (s) => `${Math.round(s.x * 100)},${Math.round(s.y * 100)},${s.d},${s.m},${s.a},${s.c},${s.i}`;

    function tick() {
        if (!G.on || G.broken || !onMap() || $gamePlayer.isTransferring()) return;
        const now = performance.now();
        if (now - G.last < SEND_MS) return;
        G.last = now;
        const fp = fpOf();
        if (!fp) { if (G.fp) leaveRoom(); return; }
        const st = localState(statusOf());
        if (fp !== G.fp || G.rejoin) {
            G.fp = fp;
            G.rejoin = false;
            G.peers.clear();
            probeReset();
            G.sent = null;
            G.joining = true;
            send({ what: 'join', room: fp, state: st });
            return;
        }
        if (G.joining) return;
        const k = keyOf(st);
        if (k === G.sent && now - G.sentAt < REPEAT_MS) return;
        G.sent = k;
        G.sentAt = now;
        send({ what: 'st', state: st });
    }

    // Вышли из комнаты (титульный экран, карта, которую не поддерживаем): другим — «ушёл», вернёмся — войдём заново
    function leaveRoom() {
        G.fp = '';
        notesLeave();
        G.joining = false;
        G.sent = null;
        G.peers.clear();
        probeReset();
        send({ what: 'leave' });
    }

    // Ушли с карты (меню, бой, сцена игры): другим — что именно (значок), пока не вернёмся
    function leaveMap() {
        if (!G.on || G.broken || G.joining || !G.fp || G.fp !== fpOf()) return;
        const st = localState(statusOf() || 1);
        G.sent = keyOf(st);
        send({ what: 'st', state: st });
    }

    // ---- Что приходит ----
    function handle(d) {
        switch (d.what) {
            case 'on': if (!G.broken) { G.on = true; G.rejoin = true; } break;
            case 'off': if (G.on) shutdown(false); notesReset(); G.fp = ''; G.joining = false; G.roster = []; G.joinQ = []; break;
            // Сокет переподключился: пока его не было, мог прийти итог сделки — спросим про незакрытые
            // Сделки без убранного/добавленного предмета сервер при обрыве уже закрыл, а итог ушёл в мёртвый сокет — карточки снимаем
            case 'rejoin': G.rejoin = true; for (const m of [trade.pending, trade.gained]) for (const e of m.values()) e.at = -Infinity; tradeReset(); break;
            case 'refused':
                G.joining = false;
                // Слишком частые входы (бегаем между картами) или сервер не ответил — подождать; остальное (нет доступа) — выключиться
                if (d.why === 'slow' || d.why === 'timeout') setTimeout(() => { G.rejoin = true; }, 6000); else shutdown(false);
                break;
            case 'peers':
                G.joining = false;
                G.peers.clear();
                for (const p of d.list || []) addPeer(p, true);
                // Пока шёл вход, герой мог сдвинуться — рамка такие состояния отбрасывает; скажем заново
                G.sent = null;
                break;
            case 'peer': addPeer(d, false); break;
            case 'gone': G.peers.delete(d.id); break;
            case 'offer-ack': tradeAck(d); break;
            case 'offered': tradeIncoming(d); break;
            case 'take': tradeTake(d); break;
            case 'give': tradeGive(d); break;
            case 'result': tradeResult(d); break;
            case 'emote': {
                const p = G.peers.get(d.id);
                if (!p) break;
                if (Number.isInteger(d.p) && d.p >= 1 && d.p <= PHRASES) peerPhrase(p, d.p);
                else if (Number.isInteger(d.b) && d.b >= 1 && d.b <= BALLOONS) peerEmote(p, d.b);
                break;
            }
            case 'roster': setRoster(d.l); break;
            case 'block-ack': blockAck(d); break;
            case 'moves': {
                const now = performance.now();
                for (const r of d.l || []) {
                    const p = G.peers.get(r[0]);
                    if (p && Number.isFinite(r[1]) && Number.isFinite(r[2])) { track(p, r[1], r[2], r[3], r[4], now); p.a = r[5]; }
                }
                break;
            }
            default: break;
        }
    }
    function addPeer(p, fresh) {
        if (!p || typeof p.id !== 'string') return;
        const old = G.peers.get(p.id);
        if (old && !fresh) { old.c = p.c; old.i = p.i; old.name = p.name; return; }
        G.peers.set(p.id, { id: p.id, name: String(p.name || '').slice(0, 40), x: p.x, y: p.y, pts: [{ t: performance.now(), x: p.x, y: p.y, d: p.d, m: p.m }], at: performance.now(), ivs: [], lag: LAG_MIN, walkT: -Infinity, d: p.d, a: p.a, c: p.c || '', i: p.i || 0 });
    }

    // ---- Как идёт чужой призрак ----
    // Точки приходят раз в 100–120 мс (так шлёт игра другого человека) и с разной задержкой сети. Раньше призрак догонял последнюю
    // точку по экспоненте: сразу после новой — почти вдвое быстрее героя, к следующей — едва ползёт, и так десять раз в секунду.
    // Теперь точки копятся со временем прихода, а рисуем путь чуть в прошлом: на «сейчас минус задержка» — между двумя соседними
    // точками, по прямой. Скорость тогда ровная, как у самого героя. Задержка — самый длинный из последних промежутков и запас:
    // следующая точка почти всегда уже пришла, и призрак не замирает. Новой точки нет — стоит на последней (не угадываем, куда
    // пошёл бы), поэтому стоящий встаёт ровно на свою клетку
    function track(p, x, y, d, m, now) {
        const pts = p.pts, last = pts[pts.length - 1];
        // Промежуток — между приходами (время точки ниже бывает сдвинуто). Считаем, только если на прежней точке человек шёл:
        // остановка на углу — не «точка запоздала», иначе задержка росла бы от каждой паузы
        const iv = now - p.at;
        p.at = now;
        if (last.m && iv < 400) { p.ivs.push(iv); if (p.ivs.length > 10) p.ivs.shift(); }
        // Призрак уже стоит на последней точке (человек стоял, или точка запоздала): путь к новой начинаем с этой минуты — точкой
        // «стоит тут до сих пор», иначе часть пути оказалась бы «в прошлом», и призрак прыгнул бы вперёд. Время самой последней не
        // двигаем: кадр мог нарисовать призрака на подходе к ней, и он шагнул бы назад
        const rt = now - p.lag;
        if (last.t < rt) pts.push({ t: rt, x: last.x, y: last.y, d: last.d, m: 0 });
        // Точки разом (см. CATCH_MS): с одним временем призрак пробежал бы их все за кадр
        const t = Math.max(now, pts[pts.length - 1].t + CATCH_MS);
        if (t - now > CATCH_MAX) { pts.length = 0; pts.push({ t: now, x, y, d, m }); return; }
        pts.push({ t, x, y, d, m });
        // За раз может прибавиться две точки, а без кадров (вкладка в фоне) play старые не убирает
        while (pts.length > KEEP_PTS) pts.shift();
    }
    // Где призрак сейчас (p.x, p.y, p.d); true — сдвинулся. Задержка тянется к нужной плавно: растёт быстро (иначе замирал бы),
    // убывает медленно (призрак лишь чуть ускоряется)
    function play(p, now, dt) {
        const want = Math.min(LAG_MAX, Math.max(LAG_MIN, (p.ivs.length ? Math.max(...p.ivs) : 0) + LAG_PAD));
        p.lag += Math.max(-100 * dt, Math.min(500 * dt, want - p.lag));
        const rt = now - p.lag, pts = p.pts;
        while (pts.length > 1 && pts[1].t <= rt) pts.shift();
        const a = pts[0], b = pts[1];
        let x = a.x, y = a.y, d = a.d;
        // Дальше SNAP клеток (перенос по карте) — не тянем, а ставим, когда до этой точки дойдёт время
        if (b && rt > a.t && Math.hypot(b.x - a.x, b.y - a.y) <= SNAP) {
            const k = (rt - a.t) / (b.t - a.t);
            x += (b.x - a.x) * k; y += (b.y - a.y) * k; d = b.d;
        }
        const moved = Math.abs(x - p.x) + Math.abs(y - p.y) > 1e-4;
        p.x = x; p.y = y; p.d = d;
        return moved;
    }

    // ---- Как рисуем ----
    // Лист героя, которого в нашей игре нет (другая сборка, подделанное имя), нельзя отдавать ImageManager: на ошибке загрузки он
    // кидает «Failed to load», а загрузчик Bitmap после трёх повторов останавливает игру (SceneManager.stop). Через Bitmap.load
    // проверять тоже нельзя — это тот же загрузчик. Поэтому спрашиваем у сервера игры сами: есть файл (простой или зашифрованный)
    // — 'ok', нет — 'error' (рисуем силуэт), ответа ещё нет — 'wait' (пока ничего)
    // Имена приходят по сети: подделанный клиент мог бы слать их десятками в секунду и завалить сервер игры запросами. Поэтому
    // новых проверок — не больше PROBE_RATE в секунду, остальные ждут в очереди (карта сменилась — очередь сброшена); кэш хранит
    // PROBE_KEEP последних имён и вытесняет самое давнее, а не сбрасывается целиком
    const PROBE_RATE = 4, PROBE_KEEP = 64;
    const probes = new Map();
    const probeQueue = [];
    let probeStarts = [], probeTimer = 0;
    function probeRun(name) {
        probeStarts.push(Date.now());
        const base = 'img/characters/' + encodeURIComponent(name);
        const has = (ext) => fetch(base + ext, { method: 'HEAD' }).then((r) => r.ok, () => false);
        has('.png').then((ok) => ok || has('.rpgmvp')).then((ok) => ok || has('.png_'))
            .then((ok) => probes.set(name, ok ? 'ok' : 'error'), () => probes.set(name, 'error'));
    }
    function probeDrain() {
        probeTimer = 0;
        const t = Date.now();
        probeStarts = probeStarts.filter((x) => t - x < 1000);
        while (probeQueue.length && probeStarts.length < PROBE_RATE) probeRun(probeQueue.shift());
        if (probeQueue.length) probeTimer = setTimeout(probeDrain, 250);
    }
    function probeReset() {
        for (const n of probeQueue) probes.delete(n);
        probeQueue.length = 0;
    }
    function sheetState(name) {
        const known = probes.get(name);
        if (known) { probes.delete(name); probes.set(name, known); return known; }
        while (probes.size >= PROBE_KEEP) probes.delete(probes.keys().next().value);
        probes.set(name, 'wait');
        probeQueue.push(name);
        if (!probeTimer) probeDrain();
        return 'wait';
    }
    // Безобидные ответы на то, что сторонние плагины спрашивают у любого «персонажа» карты, если у них нет своего значения
    function harmlessDefaults(proto) {
        const d = {
            eventId: () => 0, event: () => null, page: () => null, list: () => [], tone: () => null,
            isDamagePopupRequested: () => false, clearDamagePopup: () => {}, isAnimeLightRequested: () => false, onChangeAnimeLight: () => {},
            makeCrossFadeSpriteRequested: () => false, isFlash: () => false, igOpacity: function () { return this._opacity; },
        };
        for (const k of Object.keys(d)) if (typeof proto[k] !== 'function') proto[k] = d[k];
    }
    // Силуэт вместо листа, которого нет: серая голова и плечи, ничего внешнего
    function makeSilhouette() {
        const bmp = new Bitmap(48, 48);
        bmp.drawCircle(24, 15, 8, '#b9b4a6');
        bmp.drawCircle(24, 46, 16, '#b9b4a6');
        const sil = new Sprite(bmp);
        sil.anchor.x = 0.5;
        sil.anchor.y = 1;
        sil.visible = false;
        return sil;
    }
    let Ghost = null;
    function makeGhostClass() {
        function Game_Ghost(peer) { this.initialize(peer); }
        Game_Ghost.prototype = Object.create(Game_Character.prototype);
        Game_Ghost.prototype.constructor = Game_Ghost;
        harmlessDefaults(Game_Ghost.prototype);
        Game_Ghost.prototype.initialize = function (peer) {
            Game_Character.prototype.initialize.call(this);
            this._peer = peer;
            this._through = true;
            this._priorityType = 1;
            this._moveSpeed = 4;
            this._animT = 0;
            this._eventId = 0;
            this._mapId = 0;
            this._pageIndex = -1;
            this._sheet = 'wait';
            this.setImage('', 0);
            this.locate(peer.x, peer.y);
            this._direction = peer.d;
            this._opacity = peer.a ? OPACITY_AWAY : OPACITY;
        };
        // Свой ход вместо движения игры: по настоящему времени, а не по кадрам, — игра у кого-то может идти быстрее или медленнее
        Game_Ghost.prototype.step = function (dt, now) {
            const p = this._peer;
            if (play(p, now, dt)) p.walkT = now;
            this._realX = p.x; this._realY = p.y;
            this._x = Math.round(p.x); this._y = Math.round(p.y);
            this._direction = p.d;
            // Шагает, пока сдвигается; короткая остановка (точка чуть запоздала) шаг не сбрасывает
            if (now - p.walkT < 100) { this._animT += dt; this._pattern = [0, 1, 2, 1][Math.floor(this._animT / 0.14) % 4]; } else { this._animT = 0; this._pattern = 1; }
            // Лист — только после проверки: до неё и без листа у призрака пустая картинка (см. sheetState)
            this._sheet = sheetState(p.c);
            const want = this._sheet === 'ok' ? p.c : '';
            if (this._characterName !== want || this._characterIndex !== p.i) this.setImage(want, p.i);
            this._opacity = p.a ? OPACITY_AWAY : OPACITY;
        };
        return Game_Ghost;
    }

    // Подписи рисуются в точках игры, а картинка на телефоне вдвое меньше игры: 14 точек были 6–7 px экрана. Кегль — от того, во сколько
    // раз картинка уменьшена: имя не мельче 11 px, фраза — 12 (игра 1280 точек на телефоне стоя — 36 и 40); на компьютере прежние 14 и 15. Масштаб меряем раз в полсекунды (nearUi):
    // телефон повернули, открыли панель — имена рисуются заново (sync)
    let fitK = 1;
    function fitTick() {
        const gr = typeof Graphics !== 'undefined' ? Graphics : {}, c = gr._canvas || document.querySelector('canvas');
        const k = c ? c.getBoundingClientRect().width / (gr.width || c.width) : 0;
        if (k > 0) fitK = k;
    }
    const nameSize = () => Math.round(Math.min(36, Math.max(14, 11 / fitK)));
    const phraseSize = () => Math.round(Math.min(40, Math.max(15, 12 / fitK)));
    // Подпись над призраком; у занятого (бой, сцена, меню, «нет на месте») слева значок. Всё вокруг букв растёт вместе с кеглем. Длинное
    // имя — с многоточием: движок сжал бы его в рябую полоску (целиком оно есть в списке «Люди»)
    function labelBitmap(name, code) {
        const size = nameSize(), f = size / 14, pad = Math.round(10 * f), h = Math.round(24 * f);
        const cell = Math.round(2 * f), icon = ICON_GRID[code] ? cell * 8 + 4 : 0;
        const probe = new Bitmap(8, 8);
        probe.fontSize = size;
        const max = Math.min(440, 200 * f) - pad * 2;
        const cut = [...name];
        let text = name;
        while (cut.length > 1 && probe.measureTextWidth(text) > max) { cut.pop(); text = cut.join('').trimEnd() + '…'; }
        const w = Math.ceil(probe.measureTextWidth(text)) + pad * 2;
        const bmp = new Bitmap(w + icon, h);
        bmp.fontSize = size;
        bmp.textColor = '#e8d28a';
        bmp.outlineColor = 'rgba(0, 0, 0, 0.85)';
        bmp.outlineWidth = 4 * f;
        bmp.drawText(text, icon, 0, w, h, 'center');
        if (icon) paintIcon(bmp, code, 2, Math.round((h - cell * 8) / 2), cell);
        return bmp;
    }
    // Подпись не бледнеет вместе с призраком. Ребёнок спрайта умножает свою прозрачность на родительскую, и у занятого призрака
    // (70 из 255) значок статуса читался на четверть яркости. Берём прозрачность слоя карты, минуя самого призрака
    const LABEL_ALPHA = 0.9;
    function makeLabel(name, code) {
        const label = new Sprite(labelBitmap(name, code));
        label.anchor.x = 0.5;
        label.anchor.y = 1;
        const own = label.updateTransform;
        label.updateTransform = function () {
            own.apply(this, arguments);
            const layer = this.parent && this.parent.parent;
            if (layer) this.worldAlpha = LABEL_ALPHA * layer.worldAlpha;
        };
        return label;
    }

    function addGhost(ss, peer) {
        if (!Ghost) Ghost = makeGhostClass();
        const ghost = new Ghost(peer);
        const sprite = new Sprite_Character(ghost);
        // Плагин может переписать Sprite_Character.update, а его зовёт сам движок: ошибка не должна дойти до цикла игры
        const own = sprite.update;
        sprite.update = function () { try { own.apply(this, arguments); } catch (e) { fail(e); } };
        sprite.spriteId = 1e6 + ss.__ghosts.size;
        const label = makeLabel(peer.name || '?', iconCode(peer.a));
        const sil = makeSilhouette();
        sprite.addChild(label);
        sprite.addChild(sil);
        ss._tilemap.addChild(sprite);
        return { ghost, sprite, label, sil, name: peer.name, icon: iconCode(peer.a), size: nameSize() };
    }

    function sync(ss) {
        if (!ss._tilemap) return;
        const shown = ss.__ghosts || (ss.__ghosts = new Map());
        const live = G.on && !G.broken && !G.joining && G.fp && G.fp === fpOf();
        const now = performance.now();
        const dt = Math.min(0.1, (now - (G.frame || now)) / 1000);
        G.frame = now;
        for (const [id, g] of shown) {
            const p = G.peers.get(id);
            if (live && p && p.c && p.name === g.name) continue;
            dropBalloon(ss, g);
            ss._tilemap.removeChild(g.sprite);
            g.sprite.destroy && g.sprite.destroy({ children: true });
            shown.delete(id);
        }
        if (!live) { clearPlates(); return; }
        for (const p of G.peers.values()) {
            if (!p.c) continue;
            let g = shown.get(p.id);
            if (!g) { g = addGhost(ss, p); shown.set(p.id, g); }
            // Свежий список (сокет переподключился) заводит людей заново, а спрайт с тем же номером и ником остаётся: без этого он
            // держал бы прежнюю запись, которой ходы больше не приходят, и призрак замер бы до смены карты
            g.ghost._peer = p;
            g.ghost.step(dt, now);
            // Статус или кегль сменился — подпись рисуем заново (меняется редко); спрайт тот же, порядок детей не трогаем
            const icon = iconCode(p.a), size = nameSize();
            if (g.icon !== icon || g.size !== size) { g.icon = icon; g.size = size; g.label.bitmap = labelBitmap(p.name || '?', icon); }
            g.sil.visible = g.ghost._sheet === 'error';
            // Пока у спрайта нет картинки (лист ещё проверяется), patternHeight упал бы
            const h = g.sil.visible || !g.sprite.bitmap ? 48 : typeof g.sprite.patternHeight === 'function' ? g.sprite.patternHeight() : 48;
            g.label.y = -h - 2;
        }
        platesSync(ss, now);
    }

    // ---- Эмоции и фразы ----
    // Лист шаров проверяем у сервера игры, как листы героев (см. sheetState): не лист — ничего не рисуем и ImageManager не трогаем
    function balloonCheck() {
        if (G.balloonAsked) return;
        G.balloonAsked = true;
        const base = 'img/system/Balloon';
        const has = (ext) => fetch(base + ext, { method: 'HEAD' }).then((r) => r.ok, () => false);
        has('.png').then((ok) => ok || has('.rpgmvp')).then((ok) => ok || has('.png_'))
            .then((ok) => { G.balloon = ok ? 'ok' : 'error'; }, () => { G.balloon = 'error'; });
    }
    const mapScene = () => (onMap() ? SceneManager._scene : null);
    // «Рядом» есть у человека (пункт меню ⚙, кнопка на телефоне): слой включён, на карте, комната есть. От листа шаров не зависит:
    // фразы и список людей в игре без шаров работают
    const baseAvail = () => G.on && !G.broken && hooked && !!G.fp && !G.joining && !!(mapScene() && mapScene()._spriteset);
    function emoteAvail() {
        try { return baseAvail() && G.balloon === 'ok'; } catch (e) { return false; }
    }
    function nearAvail() {
        try { return baseAvail(); } catch (e) { return false; }
    }
    function balloonOn(ss, who, id) {
        if (Utils.RPGMAKER_NAME === 'MZ') {
            if (typeof ss.createBalloon === 'function') ss.createBalloon({ target: who, balloonId: id }); else $gameTemp.requestBalloon(who, id);
        } else who.requestBalloon(id);
    }
    // Идёт событие или реплика: шар и фраза поверх них мешали бы сцене, а герой у игры в это время занят
    const sceneBusy = () => { try { return $gameMap.isEventRunning() || $gameMessage.isBusy(); } catch (e) { return false; } };
    // Шар над своим героем и — другим — над его призраком. false — не вышло (идёт событие или реплика, рано, нет карты)
    function emote(id) {
        if (!Number.isInteger(id) || id < 1 || id > BALLOONS || !emoteAvail()) return false;
        const ss = mapScene()._spriteset;
        const now = performance.now();
        if (now - G.emoteAt < EMOTE_MS || $gamePlayer.isTransferring() || sceneBusy()) return false;
        G.emoteAt = now;
        removePlate('me');
        try { balloonOn(ss, $gamePlayer, id); } catch (e) { fail(e); }
        send({ what: 'emote', b: id });
        return true;
    }
    function peerEmote(p, id) {
        if (!G.on || G.broken || G.balloon !== 'ok' || !onMap()) return;
        const g = SceneManager._scene._spriteset && SceneManager._scene._spriteset.__ghosts && SceneManager._scene._spriteset.__ghosts.get(p.id);
        const now = performance.now();
        if (!g || now - (p.emoteAt === undefined ? -Infinity : p.emoteAt) < EMOTE_PEER_MS) return;
        p.emoteAt = now;
        removePlate(p.id);
        balloonOn(SceneManager._scene._spriteset, g.ghost, id);
    }
    // Призрак ушёл (карта, меню), а его шар ещё играет: шар уходит с ним, иначе повис бы в воздухе до конца
    function dropBalloon(ss, g) {
        if (typeof g.sprite.endBalloon === 'function') g.sprite.endBalloon();
        if (ss._balloonSprites && typeof ss.removeBalloon === 'function') for (const b of ss._balloonSprites.filter((x) => x._target === g.sprite)) ss.removeBalloon(b);
    }

    // ---- Фразы ----
    // Десять готовых фраз: по сети идёт только номер, текст каждый читает на своём языке (слова — в UI_TEXT.phrases). Плашка — спрайт
    // в тайловой карте с z = 8: выше верхних тайлов (z 4) и шаров (z 7), поэтому дерево её не закроет; она идёт за героем каждый кадр
    const PHRASES = 10, PHRASE_MS = 4000;
    const plates = new Map();      // 'me' | номер призрака → { sprite, ss, until, text }
    let plateSeq = 0;
    function removePlate(who) {
        const x = plates.get(who);
        if (!x) return;
        plates.delete(who);
        try { x.ss._tilemap.removeChild(x.sprite); if (x.sprite.destroy) x.sprite.destroy({ children: true }); } catch (e) { /* спрайта уже нет: карта сменилась */ }
    }
    const clearPlates = () => { for (const who of [...plates.keys()]) removePlate(who); };
    function plateBitmap(text) {
        const size = phraseSize(), f = size / 15, pad = Math.round(8 * f), h = Math.round(26 * f), b = Math.round(f);
        const probe = new Bitmap(8, 8);
        probe.fontSize = size;
        const w = Math.min(Math.round(260 * f), Math.ceil(probe.measureTextWidth(text)) + pad * 2);
        const bmp = new Bitmap(w, h);
        // Рамка четырьмя полосами: сплошная заливка под полупрозрачным фоном дала бы золотистый налёт
        const line = 'rgba(201, 168, 76, 0.6)';
        bmp.fillRect(0, 0, w, h, 'rgba(8, 7, 6, 0.86)');
        bmp.fillRect(0, 0, w, b, line); bmp.fillRect(0, h - b, w, b, line); bmp.fillRect(0, 0, b, h, line); bmp.fillRect(w - b, 0, b, h, line);
        bmp.fontSize = size;
        bmp.textColor = '#f0e6cc';
        bmp.outlineColor = 'rgba(0, 0, 0, 0)';
        bmp.outlineWidth = 1;
        bmp.drawText(text, 0, 0, w, h, 'center');
        return bmp;
    }
    const ownSprite = (ss) => (ss._characterSprites || []).find((s) => s._character === $gamePlayer) || null;
    function showPlate(who, n) {
        const sc = mapScene();
        const ss = sc && sc._spriteset;
        const text = String((TXT().phrases || [])[n - 1] || '');
        if (!ss || !ss._tilemap || !text) return;
        removePlate(who);
        // Шар и плашка одного героя не лежат друг на друге: новое вытесняет старое
        if (who === 'me') { const s = ownSprite(ss); if (s) dropBalloon(ss, { sprite: s }); } else { const g = ss.__ghosts && ss.__ghosts.get(who); if (g) dropBalloon(ss, g); }
        const sprite = new Sprite(plateBitmap(text));
        sprite.anchor.x = 0.5;
        sprite.anchor.y = 1;
        sprite.z = 8;
        sprite.spriteId = 2e6 + (plateSeq++ % 1e5);
        sprite.visible = false;
        ss._tilemap.addChild(sprite);
        plates.set(who, { sprite, ss, until: performance.now() + PHRASE_MS, text });
    }
    // Каждый кадр: плашка стоит над героем (над подписью — у призрака); вышел срок, сменилась карта, призрак ушёл — убираем
    function platesSync(ss, now) {
        for (const [who, x] of [...plates]) {
            if (x.ss !== ss || now > x.until) { removePlate(who); continue; }
            if (who === 'me') {
                const s = ownSprite(ss);
                x.sprite.visible = !!s;
                if (s) { x.sprite.x = s.x; x.sprite.y = s.y - (typeof s.patternHeight === 'function' ? s.patternHeight() : 48) - 6; }
            } else {
                const g = ss.__ghosts && ss.__ghosts.get(who);
                if (!g) { removePlate(who); continue; }
                x.sprite.visible = true;
                x.sprite.x = g.sprite.x;
                x.sprite.y = g.sprite.y + g.label.y - (g.label.bitmap ? g.label.bitmap.height : 24) - 2;
            }
        }
    }
    function phrase(n) {
        if (!Number.isInteger(n) || n < 1 || n > PHRASES || !nearAvail()) return false;
        const now = performance.now();
        // Общий с шарами предел: оба идут одним счётчиком и на сервере
        if (now - G.emoteAt < EMOTE_MS || $gamePlayer.isTransferring() || sceneBusy()) return false;
        G.emoteAt = now;
        showPlate('me', n);
        send({ what: 'emote', p: n });
        return true;
    }
    function peerPhrase(p, n) {
        if (!G.on || G.broken || !onMap()) return;
        const now = performance.now();
        const ss = SceneManager._scene._spriteset;
        if (!ss || !ss.__ghosts || !ss.__ghosts.has(p.id) || now - (p.emoteAt === undefined ? -Infinity : p.emoteAt) < EMOTE_PEER_MS) return;
        p.emoteAt = now;
        showPlate(p.id, n);
    }

    // ---- Что делает человек (значок у ника, слово в списке «Люди») ----
    // 0 свободен, 1 занят (прочее: пересылка, конец игры, сцены плагинов), 2 бой, 3 сцена или разговор на карте, 4 меню, 5 нет на месте.
    // Сцену после карты берём из _nextScene: Scene_Map.stop зовётся, когда следующая уже назначена (SceneManager.goto в MV и MZ).
    // «Нет на месте» важнее остального — на него отвечаем «ждать ли человека»
    const AWAY_MS = 120e3;
    function statusOf() {
        const s = SceneManager._nextScene || SceneManager._scene;
        // Долгая сцена без нажатий (автотекст, ролик) — человек играет, «нет на месте» только вне сцены; скрытая вкладка — всегда
        const watching = s instanceof Scene_Map && sceneBusy();
        if (document.visibilityState === 'hidden' || (!watching && Date.now() - (window.__rpgActiveAt || Date.now()) > AWAY_MS)) return 5;
        if (s instanceof Scene_Map) return sceneBusy() ? 3 : 0;
        if (typeof Scene_Battle !== 'undefined' && s instanceof Scene_Battle) return 2;
        if (typeof Scene_MenuBase !== 'undefined' && s instanceof Scene_MenuBase) return 4;
        return 1;
    }
    const iconCode = (a) => (a >= 2 && a <= 5 ? a : 0);
    // Значки 8×8 клеток (# золото, o свет); меню, бой, сцена, «нет на месте». Для 0 и 1 значка нет — только бледность
    const ICON_GRID = {
        2: ['......##', '.....#o#', '....#o#.', '#..#o#..', '.##o#...', '..##....', '.#..#...', '#.......'],
        3: ['.######.', '#......#', '#.o.o.o#', '#......#', '.###.##.', '...##...', '..#.....', '........'],
        4: ['########', '#......#', '#.####.#', '#......#', '#.####.#', '#......#', '#.##...#', '########'],
        5: ['....####', '......#.', '.....#..', '....####', '###.....', '..#.....', '.#......', '###.....'],
    };
    const ICON_GOLD = '#c9a84c', ICON_LIGHT = '#f0d080';
    // На подпись над призраком: клетка — 2 px при кегле 14 (cell), тень вполовину клетки, чтобы читалось на любой карте
    function paintIcon(bmp, code, x0, y0, cell) {
        const grid = ICON_GRID[code];
        for (const [d, col] of [[Math.round(cell / 2), 'rgba(0, 0, 0, 0.7)'], [0, null]]) {
            grid.forEach((row, y) => [...row].forEach((c, x) => {
                if (c !== '#' && c !== 'o') return;
                bmp.fillRect(x0 + x * cell + d, y0 + y * cell + d, cell, cell, col || (c === 'o' ? ICON_LIGHT : ICON_GOLD));
            }));
        }
    }
    // Тот же значок в списке «Люди»: svg из квадратиков, подпись — слово статуса
    function iconSvg(code) {
        const NS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('viewBox', '0 0 8 8');
        svg.setAttribute('width', '16');
        svg.setAttribute('height', '16');
        svg.setAttribute('shape-rendering', 'crispEdges');
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', (Tx('st_names') || [])[code] || '');
        ICON_GRID[code].forEach((row, y) => [...row].forEach((c, x) => {
            if (c !== '#' && c !== 'o') return;
            const r = document.createElementNS(NS, 'rect');
            r.setAttribute('x', String(x)); r.setAttribute('y', String(y)); r.setAttribute('width', '1'); r.setAttribute('height', '1');
            r.setAttribute('fill', c === 'o' ? ICON_LIGHT : ICON_GOLD);
            svg.appendChild(r);
        }));
        return svg;
    }
    // Ушёл с карты (бой, меню) или вкладка спрятана: игра на карте не рисует кадры и tick молчит — статус шлём отсюда
    function statusTick() {
        if (!G.on || G.broken || G.joining || !G.fp || G.fp !== fpOf()) return;
        if (onMap() && document.visibilityState !== 'hidden') return;
        const st = localState(statusOf());
        const k = keyOf(st);
        if (k === G.sent) return;
        G.sent = k;
        G.sentAt = performance.now();
        send({ what: 'st', state: st });
    }

    // ---- Кто ещё в этой игре ----
    // Сервер (gh:roster) присылает по строке на человека: ключ, ник, где он — 'h' на этой же карте (и номер призрака), 'm' на другой
    // карте этой игры, 't' в меню или на титуле. Мест и клеток на других картах нет: «Аня, в сцене, на другой карте» сказало бы
    // лишнее (и спойлер). Расстояние до тех, кто на этой карте, считаем сами по призракам, которых уже видим
    function setRoster(l) {
        const rows = [];
        for (const r of Array.isArray(l) ? l : []) {
            if (!Array.isArray(r) || typeof r[0] !== 'string' || typeof r[1] !== 'string' || (r[2] !== 'h' && r[2] !== 'm' && r[2] !== 't')) continue;
            rows.push({ k: r[0].slice(0, 16), name: r[1].slice(0, 40), w: r[2], id: typeof r[3] === 'string' ? r[3] : '' });
            if (rows.length >= 20) break;
        }
        const now = performance.now();
        for (const r of rows) {
            // Ключ меняется с перезапуском сервера (соль), ник — нет: по обоим, чтобы «тоже в этой игре» не повторялось
            if (!G.seenK.has(r.k) && !G.seenN.has(r.name)) G.joinQ.push({ k: r.k, name: r.name, at: now });
            G.seenK.add(r.k);
            G.seenN.add(r.name);
        }
        G.roster = rows;
        if (near.open) renderTab(false);
    }
    const JOIN_KEEP_MS = 60e3, JOIN_SHOW_MS = 4000;
    let joinHold = 0;
    // Тихая плашка «Аня тоже в этой игре» — один раз на человека за открытие игры. Не во время сцены, меню, боя и скрытия (H): картинка
    // важнее; пока открыта панель «Рядом» — список уже на экране; открытое меню ⚙ (особенно на телефоне) плашка не закрывает и рядом
    // с передачей предмета не толкается — ждёт в очереди (она живёт минуту) и выходит, когда меню закрыли, а на просьбу ответили
    function joinTick() {
        const now = performance.now();
        G.joinQ = G.joinQ.filter((e) => now - e.at < JOIN_KEEP_MS && G.roster.some((r) => r.k === e.k));
        if (!G.joinQ.length || now < joinHold || !onMap() || sceneBusy() || near.open || tradeBusy() || document.querySelector('#_sys_panel._open')) return;
        if (window.__rpgPanic && window.__rpgPanic.isOn()) return;
        if (typeof window.__rpgNote !== 'function') return;
        // Больше двух имён в одну строку не лезут — остальные следующей плашкой
        const take = G.joinQ.splice(0, 2);
        joinHold = now + JOIN_SHOW_MS + 300;
        window.__rpgNote(Tx('nearby_too', take.map((e) => e.name).join(', '), take.length), JOIN_SHOW_MS);
    }

    // ---- Панель «Рядом» ----
    // Одна запись вместо двух строк меню ⚙ («Эмоция», «Передать»): на компьютере строка «Рядом» в ⚙, на телефоне — круглая кнопка рядом
    // с ⚙. Панель — вкладки из реестра nearTab({ id, label, order, side, avail, render(box, fresh) }): fresh = true — box пуст, строим;
    // иначе (раз в полсекунды и при новом списке людей) только обновляем, не сбрасывая то, что человек делает. Новые вкладки
    // добавляют вызовом nearTab, панель не переписывается. side — вкладку читают, а не нажимают один раз: на телефоне лёжа она встаёт
    // полосой справа, и картинка с репликой видны целиком; шары и фразы — низкой полосой поверх игры, чтобы картинка не прыгала
    const TXT = () => window.__rpgGhostsText || { emote: 'Emote', emote_names: [] };
    const near = { el: null, tabs: null, slot: null, body: null, open: false, tab: '', last: '', sig: '', at: '', moved: -1e9 };
    const nearTabs = [];
    let btn = null, emoRow = null, rowReady = false;
    const coarse = () => !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
    const tabsNow = () => nearTabs.filter((t) => { try { return t.avail(); } catch (e) { return false; } });
    function nearTab(t) {
        if (!t || typeof t.id !== 'string' || nearTabs.some((x) => x.id === t.id)) return;
        nearTabs.push(t);
        nearTabs.sort((a, b) => a.order - b.order);
    }
    function nearCss() {
        if (document.getElementById('_near_css')) return;
        const st = document.createElement('style');
        st.id = '_near_css';
        st.textContent = `
            #_near { position: fixed; top: calc(max(12px, env(safe-area-inset-top)) + 52px); right: max(12px, env(safe-area-inset-right)); z-index: 2147483621; display: none; flex-direction: column; width: 360px; max-width: calc(100vw - 24px); max-height: calc(100dvh - 120px); box-sizing: border-box; border-radius: var(--mk-radius-lg, 12px); background: var(--mk-bg-raise, #1c1a17); border: 1px solid var(--mk-line-window, rgba(232,210,160,0.14)); box-shadow: 0 12px 32px rgba(0,0,0,0.55); touch-action: manipulation; font: 400 14px/1.4 var(--mk-font, system-ui, sans-serif); color: var(--mk-text, #e8dfc8); }
            #_near._open { display: flex; }
            /* Шапка: вкладки и крестик в одну строку; в полосе справа — заголовок с крестиком, вкладки под ними */
            #_near ._n_head { flex: none; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; border-bottom: 1px solid var(--mk-hair, rgba(232,210,160,0.10)); }
            #_near ._n_title { display: none; color: var(--mk-gold-light, #e0bf66); font: 600 22px/1.1 var(--mk-font, system-ui, sans-serif); }
            #_near ._mk_x { margin: 0 12px 0 4px; }
            #_near ._n_tabs { display: flex; min-width: 0; }
            #_near ._n_tab { flex: 1 1 auto; min-width: 0; min-height: 50px; padding: 0 4px; margin-bottom: -1px; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--mk-text-dim, #b6aa8f); font: 500 14px/1 var(--mk-font, system-ui, sans-serif); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
            #_near ._n_tab[aria-selected="true"] { color: var(--mk-gold-light, #e0bf66); border-bottom-color: var(--mk-gold, #c9a84c); }
            #_near ._mk_x:focus-visible, #_near ._n_tab:focus-visible, #_near ._n_ph:focus-visible, #_near ._n_row button:focus-visible, #_near ._n_go:focus-visible { outline: 2px solid var(--mk-gold, #c9a84c); outline-offset: -2px; }
            @media (hover: hover) { #_near ._n_tab:hover { color: var(--mk-gold-light, #e0bf66); } }
            /* Нажатие на телефоне (наведения там нет) — тот же отклик, что у меню ⚙ и во всей библиотеке: золотая заливка и рамка */
            #_near ._n_tab:active { color: var(--mk-gold-light, #e0bf66); background: var(--mk-gold-fill, rgba(201,168,76,0.08)); }
            #_near ._n_bar button:active, #_near ._n_chip:active, #_near ._n_nrow ._t_btn:not(._main):active { border-color: var(--mk-gold-line-strong, rgba(201,168,76,0.6)); background: var(--mk-gold-fill, rgba(201,168,76,0.08)); }
            #_near ._n_bar button._stop:active { border-color: var(--mk-danger, #dc7a5c); background: rgba(220,122,92,0.12); }
            #_near ._n_row button:active, #_near ._n_toggle:active { background: var(--mk-gold-fill, rgba(201,168,76,0.08)); }
            #_near ._n_blk:active { color: var(--mk-gold-light, #e0bf66); }
            #_near_btn:active { border-color: var(--mk-gold-line-strong, rgba(201,168,76,0.6)); color: var(--mk-gold-light, #e0bf66); }
            #_near ._n_body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 8px; }
            #_near ._n_note { margin: 0 0 8px; color: var(--mk-text-dim, #b6aa8f); }
            #_near ._n_note[hidden] { display: none; }
            #_near ._n_empty { margin: 0; padding: 14px 8px; color: var(--mk-text-dim, #b6aa8f); text-align: center; }
            #_near ._wait, #_near ._busy { opacity: 0.45; }
            /* Шары — из листа самой игры. Значок — фон у span, а не canvas: страница игры красит любой canvas на себя (по центру, на весь экран) */
            #_emote_row { display: grid; grid-template-columns: repeat(5, 44px); justify-content: center; gap: 6px 10px; }
            #_emote_row ._emote_b { width: 44px; height: 44px; padding: 0; display: flex; align-items: center; justify-content: center; border-radius: var(--mk-radius-sm, 6px); border: 1px solid transparent; background: none; cursor: pointer; }
            #_emote_row ._emote_i { display: block; width: 36px; height: 36px; background: center / contain no-repeat; pointer-events: none; }
            #_emote_row ._emote_b:focus-visible { outline: 2px solid var(--mk-gold, #c9a84c); outline-offset: -2px; }
            @media (hover: hover) { #_emote_row ._emote_b:hover { border-color: var(--mk-gold-line-strong, rgba(201,168,76,0.6)); background: var(--mk-gold-fill, rgba(201,168,76,0.08)); } }
            #_emote_row ._emote_b:active { border-color: var(--mk-gold-line-strong, rgba(201,168,76,0.6)); background: var(--mk-gold-fill, rgba(201,168,76,0.08)); }
            #_near ._n_phr { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; }
            #_near ._n_ph, #_near ._n_go { min-height: 44px; padding: 0 10px; box-sizing: border-box; border-radius: var(--mk-radius-sm, 6px); border: 1px solid var(--mk-gold-line, rgba(201,168,76,0.3)); background: none; color: inherit; font: 500 14px/1.2 var(--mk-font, system-ui, sans-serif); cursor: pointer; touch-action: manipulation; }
            #_near ._n_ph[aria-disabled="true"] { cursor: default; }
            @media (hover: hover) { #_near ._n_ph:hover, #_near ._n_go:hover { border-color: var(--mk-gold-line-strong, rgba(201,168,76,0.6)); background: var(--mk-gold-fill, rgba(201,168,76,0.08)); } }
            #_near ._n_ph:active, #_near ._n_go:active { border-color: var(--mk-gold-line-strong, rgba(201,168,76,0.6)); background: var(--mk-gold-fill, rgba(201,168,76,0.08)); }
            #_near ._n_go { display: block; width: 100%; margin-bottom: 4px; text-align: left; }
            #_near ._n_row { display: grid; grid-template-columns: 16px minmax(0, 1fr) auto; column-gap: 10px; align-items: center; min-height: 44px; padding: 4px 4px; border-bottom: 1px solid rgba(201,168,76,0.12); }
            #_near ._n_row:last-child { border-bottom: 0; }
            #_near ._n_ic { grid-row: 1 / span 2; display: flex; align-items: center; }
            #_near ._n_name { grid-column: 2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
            #_near ._n_where { grid-column: 2; color: var(--mk-text-dim, #b6aa8f); font-size: 13px; overflow-wrap: anywhere; }
            #_near ._n_where._err { color: #e0a090; }
            #_near ._n_blk { grid-column: 3; grid-row: 1 / span 2; width: 44px; height: 44px; padding: 0; display: flex; align-items: center; justify-content: center; border: 0; background: none; color: var(--mk-text-dim, #b6aa8f); cursor: pointer; }
            #_near ._n_blk svg { width: 20px; height: 20px; fill: currentColor; }
            @media (hover: hover) { #_near ._n_blk:hover { color: var(--mk-gold-light, #e0bf66); } }
            #_near ._n_give { grid-column: 3; grid-row: 1; width: auto; margin: 4px 0; }
            #_near ._n_ask { grid-column: 2 / span 2; margin: 0; padding: 4px 0 6px; }
            #_near ._n_bar { grid-column: 2 / span 2; display: flex; gap: 8px; padding-bottom: 4px; }
            #_near ._n_bar button { flex: 1; min-height: 44px; border-radius: var(--mk-radius-sm, 6px); border: 1px solid var(--mk-gold-line, rgba(201,168,76,0.3)); background: none; color: inherit; font: 500 14px/1 var(--mk-font, system-ui, sans-serif); cursor: pointer; }
            /* «Заблокировать» — цвет опасного действия, как «Закончить» в «Играть вместе»: золотом залито только то, к чему рука тянется не зря */
            #_near ._n_bar button._stop { color: var(--mk-danger, #dc7a5c); border-color: rgba(220,122,92,0.45); }
            /* Телефон: шторка снизу на всю ширину, золотая полоска сверху — как у всех шторок. Стоя — по самой высокой вкладке за это открытие
               (--rpg-ph, место П): иначе ряд вкладок прыгал из-под пальца */
            #_near._sheet { top: auto; left: 0; right: 0; bottom: 0; width: auto; max-width: none; min-height: min(50dvh, var(--rpg-ph, 0px)); max-height: 50dvh; padding-top: 14px; border-radius: 12px 12px 0 0; border-width: 1px 0 0; background: var(--mk-bg-card, #171512); }
            #_near._sheet::before { content: ''; position: absolute; top: 8px; left: 50%; width: 44px; height: 4px; margin-left: -22px; border-radius: 2px; background: var(--mk-gold-line-strong, rgba(201,168,76,0.6)); }
            #_near ._n_grip { display: none; position: absolute; top: 0; left: 0; right: 0; height: 14px; z-index: 1; touch-action: none; cursor: grab; }
            #_near._sheet ._n_grip { display: block; }
            #_near._sheet ._n_head { touch-action: none; }
            #_near._sheet ._mk_x { margin-right: max(12px, env(safe-area-inset-right)); }
            #_near._sheet ._n_body { padding: 6px max(10px, env(safe-area-inset-right)) calc(6px + env(safe-area-inset-bottom)) max(10px, env(safe-area-inset-left)); }
            /* Телефон лёжа: низкая полоса поверх игры — шары в одну строку, фразы в две */
            @media (max-height: 500px) and (orientation: landscape) {
                #_near._sheet { max-height: 45dvh; padding-top: 0; }
                #_near._sheet::before, #_near._sheet ._n_grip { display: none; }
                #_near._sheet ._mk_x { margin-left: 8px; }
                #_near._sheet ._n_tab { min-height: 48px; }
                #_near._sheet ._n_body { padding-top: 4px; padding-bottom: calc(4px + env(safe-area-inset-bottom)); }
                #_near._sheet #_emote_row { grid-template-columns: repeat(10, 44px); gap: 0 6px; }
                #_near._sheet ._n_phr { grid-template-columns: repeat(5, 1fr); }
            }
            /* Лёжа, вкладка для чтения — полоса в месте П (rpg-fixes.js, ._rpg_place): та же ширина и та же шапка, что у «Кто есть кто» */
            @media (orientation: landscape) {
                #_near._sheet._side { top: 0; left: auto; width: calc(var(--rpg-pw, 320px) + env(safe-area-inset-right)); max-height: none; padding: 0 env(safe-area-inset-right) 0 0; border-radius: 0; border-width: 0 0 0 1px; box-shadow: none; }
                #_near._side::before, #_near._side ._n_grip { display: none; }
                #_near._side ._n_head { grid-template-rows: 64px auto; }
                #_near._side ._n_title { display: block; padding-left: 20px; }
                #_near._side ._mk_x { grid-area: 1 / 2; margin: 0 12px; }
                #_near._side ._n_tabs { grid-area: 2 / 1 / auto / span 2; padding: 0 6px; }
                #_near._side ._n_tab { min-height: 44px; padding: 0 3px; font-size: 13px; }
                #_near._side ._n_body { padding: 8px 12px 12px; }
            }
            @media (max-height: 500px) and (orientation: landscape) { #_near._side ._n_head { grid-template-rows: 52px auto; } #_near._side ._n_title { padding-left: 16px; } }
            #_near_btn { position: fixed; top: max(12px, env(safe-area-inset-top)); right: calc(max(12px, env(safe-area-inset-right)) + 104px); z-index: 2147483620; width: 44px; height: 44px; padding: 0; display: none; align-items: center; justify-content: center; border-radius: 50%; border: 1px solid var(--mk-line-pic, rgba(232,210,160,0.22)); background: rgba(8,7,6,0.6); color: var(--mk-text, #e8dfc8); opacity: 0.8; touch-action: manipulation; }
            #_near_btn._show { display: flex; }
            #_near_btn._open { opacity: 1; border-color: var(--mk-gold-line-strong, rgba(201,168,76,0.6)); color: var(--mk-gold-light, #e0bf66); }
            #_near_btn svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
        `;
        document.head.appendChild(st);
    }
    // Ряд из десяти шаров: рисуем их из листа самой игры (она может быть и зашифрована — берём то, что игра уже расшифровала)
    function drawRow() {
        const bmp = ImageManager.loadSystem('Balloon');
        let tries = 0;
        const paint = () => {
            if (!emoRow || rowReady) return;
            if (bmp.isError && bmp.isError()) { G.balloon = 'error'; return; }
            const src = bmp.isReady && bmp.isReady() ? bmp.canvas || bmp._canvas : null;
            if (!src) { if (++tries < 100) setTimeout(paint, 100); return; }
            rowReady = true;
            // Лист с чужого адреса «пачкает» холст и значок не снять — тогда шаров нет, а игра идёт как шла
            try {
                const tmp = document.createElement('canvas');
                tmp.width = 48; tmp.height = 48;
                const ctx = tmp.getContext('2d');
                emoRow.querySelectorAll('._emote_i').forEach((el, i) => {
                    ctx.clearRect(0, 0, 48, 48);
                    ctx.drawImage(src, BALLOON_FRAME * 48, i * 48, 48, 48, 0, 0, 48, 48);
                    el.style.backgroundImage = `url(${tmp.toDataURL('image/png')})`;
                });
            } catch (e) { G.balloon = 'error'; }
        };
        paint();
    }
    // Занята сцена: кнопки шаров и фраз тускнеют и над ними одна строка «почему» — иначе нажатие молча не срабатывало
    function busyMark(box, fresh, grid) {
        if (fresh) { box._note = kid('p', '_n_note', Tx('nearby_busy')); box.insertBefore(box._note, box.firstChild); }
        const busy = sceneBusy();
        box._note.hidden = !busy;
        grid.classList.toggle('_busy', busy);
        grid.classList.toggle('_wait', !busy && performance.now() - G.emoteAt < EMOTE_MS);
        for (const b of grid.children) b.setAttribute('aria-disabled', String(busy));
    }
    const loud = (e) => { e.stopPropagation(); };
    nearTab({
        id: 'b', order: 10, label: () => (Tx('nearby_tabs') || [])[0] || '', avail: () => G.balloon === 'ok',
        render(box, fresh) {
            if (!emoRow) {
                const names = TXT().emote_names || [];
                emoRow = kid('div');
                emoRow.id = '_emote_row';
                emoRow.setAttribute('role', 'group');
                emoRow.setAttribute('aria-label', TXT().emote);
                for (let i = 1; i <= BALLOONS; i++) {
                    const b = kid('button');
                    b.type = 'button';
                    b.className = '_emote_b';
                    b.dataset.b = String(i);
                    b.setAttribute('aria-label', names[i - 1] || String(i));
                    b.title = names[i - 1] || '';
                    b.appendChild(kid('span', '_emote_i'));
                    b.addEventListener('click', (e) => { loud(e); if (b.getAttribute('aria-disabled') !== 'true' && emote(i)) closeNear(); });
                    emoRow.appendChild(b);
                }
            }
            if (fresh) box.appendChild(emoRow);
            busyMark(box, fresh, emoRow);
            if (fresh && !rowReady) drawRow();
        },
    });
    nearTab({
        id: 'p', order: 20, label: () => (Tx('nearby_tabs') || [])[1] || '', avail: () => true,
        render(box, fresh) {
            if (fresh) {
                box._grid = kid('div', '_n_phr');
                (Tx('phrases') || []).slice(0, PHRASES).forEach((text, i) => {
                    const b = kid('button', '_n_ph', text);
                    b.type = 'button';
                    b.dataset.p = String(i + 1);
                    b.addEventListener('click', (e) => { loud(e); if (b.getAttribute('aria-disabled') !== 'true' && phrase(i + 1)) closeNear(); });
                    box._grid.appendChild(b);
                });
                box.appendChild(box._grid);
            }
            busyMark(box, fresh, box._grid);
        },
    });
    // Расстояние и слово статуса — только для тех, кто на этой же карте; про другие карты сказано одно «на другой карте»
    function whereOf(r) {
        if (r.w === 'm') return Tx('nearby_map');
        if (r.w === 't') return Tx('nearby_title');
        const p = G.peers.get(r.id);
        if (!p) return '';
        const n = Math.round(Math.abs(p.x - $gamePlayer._realX) + Math.abs(p.y - $gamePlayer._realY));
        const word = iconCode(p.a) ? (Tx('st_names') || [])[p.a] : '';
        return Tx('nearby_here', n) + (word ? ', ' + word : '');
    }
    const distOf = (r) => { const p = G.peers.get(r.id); return p ? Math.abs(p.x - $gamePlayer._realX) + Math.abs(p.y - $gamePlayer._realY) : 1e9; };
    const WHERE_ORDER = { h: 0, m: 1, t: 2 };
    function sortedRoster() {
        return G.roster.slice().sort((a, b) => WHERE_ORDER[a.w] - WHERE_ORDER[b.w] || (a.w === 'h' ? distOf(a) - distOf(b) : 0) || a.name.localeCompare(b.name));
    }
    const blk = { ask: '', err: '', errT: 0 };
    function blockAck(d) {
        if (!d || !d.error) return;
        // «Заблокировать» не вышло (сеть, слишком часто): строка человека говорит об этом четыре секунды. Если всё вышло — ничего: он сам
        // пропадёт из списка со следующим списком людей
        blk.err = String(d.k || '');
        clearTimeout(blk.errT);
        blk.errT = setTimeout(() => { blk.err = ''; if (near.open) renderTab(false); }, 4000);
        if (near.open) renderTab(false);
    }
    nearTab({
        id: 'people', order: 30, side: true, label: () => (Tx('nearby_tabs') || [])[2] || '', avail: () => true,
        render(box, fresh) {
            const rows = sortedRoster();
            // «где» и номер призрака — в подписи списка: строка с другим «где» должна перестроиться, а не доставаться устаревшей из _where
            const canGive = (r) => r.w === 'h' && !trade.out && nearby().some((p) => p.id === r.id);
            const giving = rows.some((r) => r.k === blk.ask && canGive(r));
            const sig = rows.map((r) => `${r.k}:${r.w}:${r.id}:${r.w === 'h' && G.peers.get(r.id) ? iconCode(G.peers.get(r.id).a) : 0}`).join(',') + `|${blk.ask}|${giving}|${blk.err}`;
            if (fresh || box._sig !== sig) {
                box.textContent = '';
                box._sig = sig;
                box._where = new Map();
                if (!rows.length) { box.appendChild(kid('p', '_n_empty', Tx('nearby_empty'))); return; }
                for (const r of rows) {
                    const row = kid('div', '_n_row');
                    const ic = kid('span', '_n_ic');
                    const p = r.w === 'h' ? G.peers.get(r.id) : null;
                    if (p && iconCode(p.a)) ic.appendChild(iconSvg(iconCode(p.a)));
                    row.append(ic, kid('span', '_n_name', r.name));
                    if (blk.ask === r.k) {
                        // Тому, кто рядом, отсюда же и передают предмет: список людей — не список на блокировку
                        if (giving) {
                            const give = kid('button', '_n_go _n_give', Tx('trade'));
                            give.type = 'button';
                            give.addEventListener('click', (e) => { loud(e); closeNear(); tradeOpen(r.id); });
                            row.appendChild(give);
                        }
                        row.appendChild(kid('p', '_n_ask', Tx('nearby_block_ask', r.name)));
                        const bar = kid('div', '_n_bar');
                        const yes = kid('button', '_stop', Tx('nearby_block')), no = kid('button', '', Tx('nearby_cancel'));
                        yes.type = no.type = 'button';
                        yes.addEventListener('click', (e) => { loud(e); blk.ask = ''; blk.err = ''; send({ what: 'block', k: r.k }); renderTab(false); });
                        no.addEventListener('click', (e) => { loud(e); blk.ask = ''; renderTab(false); });
                        bar.append(yes, no);
                        row.appendChild(bar);
                    } else {
                        const where = kid('span', '_n_where' + (blk.err === r.k ? ' _err' : ''), blk.err === r.k ? Tx('trade_err') : whereOf(r));
                        box._where.set(r.k, [where, r]);
                        // «⋯», а не слово «Заблокировать» у каждого: само действие и вопрос — в раскрытой строке
                        const b = kid('button', '_n_blk');
                        b.type = 'button';
                        b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5.5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="18.5" cy="12" r="1.9"/></svg>';
                        b.setAttribute('aria-label', `${Tx('nearby_block')}, ${r.name}`);
                        b.addEventListener('click', (e) => { loud(e); blk.ask = r.k; renderTab(false); });
                        row.append(where, b);
                    }
                    box.appendChild(row);
                }
                return;
            }
            // Список тот же — обновляем только «рядом, N шагов»: подтверждение и фокус не трогаем
            for (const [k, [el, r]] of box._where) if (blk.err !== k) { const t = whereOf(r); if (el.textContent !== t) el.textContent = t; }
        },
    });
    nearTab({
        id: 'give', order: 40, side: true, label: () => (Tx('nearby_tabs') || [])[3] || '', avail: () => true,
        render(box, fresh) {
            const list = nearby();
            const sig = (trade.out ? 'w' + trade.out.name : '') + '|' + list.map((p) => p.id).join(',');
            if (!fresh && box._sig === sig) return;
            box._sig = sig;
            box.textContent = '';
            if (trade.out) { box.appendChild(kid('p', '_n_empty', Tx('trade_wait', trade.out.name))); return; }
            if (!list.length) { box.appendChild(kid('p', '_n_empty', Tx('nearby_give_far'))); return; }
            for (const p of list) {
                const b = kid('button', '_n_go', p.name);
                b.type = 'button';
                b.addEventListener('click', (e) => { loud(e); closeNear(); tradeOpen(p.id); });
                box.appendChild(b);
            }
        },
    });
    function renderTab(fresh) {
        const t = nearTabs.find((x) => x.id === near.tab);
        if (!t || !near.el) return;
        if (fresh) { near.body.textContent = ''; near.body.dataset.tab = t.id; near.body.id = '_n_panel_' + t.id; }
        try { t.render(near.body, !!fresh); } catch (e) { fail(e); }
        nearPlace();
    }
    // Как панель стоит: 'win' — окошко под ⚙ (мышь), 'side' — полоса справа, 'low' — снизу. Стили решают то же самое классами и @media,
    // поэтому при повороте вид меняется сам, а отсюда об этом узнаёт место П
    function nearAt() {
        const c = near.el.classList;
        return !c.contains('_sheet') ? 'win' : c.contains('_side') && !window.__rpgPanel.sheet() ? 'side' : 'low';
    }
    // Высота нужна шторке стоя. Лёжа — 1: высота полосы осталась бы за шторкой после поворота, и картинка стояла бы меньше, чем может
    const nearHigh = () => (window.__rpgPanel.sheet() ? near.el.offsetHeight : 1);
    // Место П — по нынешнему виду: сменили вкладку, повернули телефон, вырос список. Плашка после P идёт за панелью: в полосе справа она
    // первой строкой под вкладками, иначе легла бы на крестик
    function nearPlace() {
        const l = window.__rpgPanel;
        if (!l || !near.open || !near.el.offsetHeight) return;
        l.size('near', nearHigh());
        const at = nearAt();
        if (at !== near.at && near.at) {
            near.moved = performance.now();
            if (window.__rpgToastFollow) window.__rpgToastFollow();
        }
        near.at = at;
    }
    function drawTabs() {
        const list = tabsNow();
        const sig = list.map((t) => t.id).join(',');
        const mark = () => { for (const b of near.tabs.children) b.setAttribute('aria-selected', String(b.dataset.tab === near.tab)); };
        // Выбрали другую — те же кнопки: построенные заново уронили бы фокус клавиатуры
        if (sig === near.sig) { mark(); return; }
        near.sig = sig;
        near.tabs.textContent = '';
        for (const t of list) {
            const b = kid('button', '_n_tab', typeof t.label === 'function' ? t.label() : t.label);
            b.type = 'button';
            b.id = '_n_tab_' + t.id;
            b.dataset.tab = t.id;
            b.setAttribute('role', 'tab');
            b.addEventListener('click', (e) => { loud(e); selectTab(t.id); });
            near.tabs.appendChild(b);
        }
        mark();
    }
    function selectTab(id) {
        near.tab = id;
        near.last = id;
        near.el.classList.toggle('_side', near.el.classList.contains('_sheet') && !!nearTabs.find((t) => t.id === id).side);
        drawTabs();
        renderTab(true);
    }
    function buildNear() {
        if (near.el) return;
        nearCss();
        const el = kid('div');
        el.id = '_near';
        el.setAttribute('role', 'group');
        el.setAttribute('aria-label', Tx('nearby'));
        near.tabs = kid('div', '_n_tabs');
        near.tabs.setAttribute('role', 'tablist');
        near.body = kid('div', '_n_body');
        near.body.setAttribute('role', 'tabpanel');
        near.slot = kid('div', '_rpg_slot');
        const grip = kid('div', '_n_grip'), head = kid('div', '_n_head');
        head.append(kid('div', '_n_title', Tx('nearby')), near.tabs, crossBtn(closeNear));
        el.append(grip, head, near.slot, near.body);
        near.el = el;
        swipeDown(el, [grip, head], closeNear, () => nearAt() === 'low');
        // Касания и колесо — не игре (MV принял бы касание за ход героя); как у меню ⚙
        shield(el);
        // Не внутрь #_sys_menu_container: его целиком прячут, когда сбоку открыта панель (html._rpg_pstrip). Нажатие мимо закрывает панель
        // и до игры не доходит — rpg-fixes.js, setupNearOutside: слушатели отсюда стояли бы после перехватчика касаний
        document.body.appendChild(el);
        window.addEventListener('keydown', (e) => {
            // Esc в поле подписи плашки после P (она в слоте панели) — отмена подписи, панель остаётся
            if (e.key !== 'Escape' || !near.open || (e.target && e.target.closest && e.target.closest('#_shot'))) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            closeNear();
        }, true);
        // Повернули телефон — полоса стала шторкой или наоборот: новое место и высота в том же кадре
        new ResizeObserver(nearPlace).observe(el);
    }
    // Смахивание шторки вниз: тянут за полоску сверху и за вкладки или заголовок; дальше порога — закрыть, иначе вернуть на место.
    // Нажатие без сдвига проходит как обычно, а клик сразу после смахивания гасим — иначе он попал бы во вкладку под пальцем
    function swipeDown(panel, zones, close, active) {
        let d = null, swiped = false;
        zones.forEach((z) => {
            z.addEventListener('pointerdown', (e) => { d = e.button || !active() ? null : { id: e.pointerId, y: e.clientY, dy: 0, on: false }; });
            z.addEventListener('pointermove', (e) => {
                if (!d || e.pointerId !== d.id) return;
                d.dy = Math.max(0, e.clientY - d.y);
                if (!d.on && d.dy > 8) { d.on = true; panel.style.transition = 'none'; try { z.setPointerCapture(e.pointerId); } catch (x) { /* без захвата */ } }
                if (d.on) panel.style.transform = `translateY(${d.dy}px)`;
            });
            const end = (e, cancel) => {
                if (!d || e.pointerId !== d.id) return;
                const g = d;
                d = null;
                if (!g.on) return;
                swiped = true;
                setTimeout(() => { swiped = false; }, 0);
                panel.style.transition = 'transform 160ms ease-out';
                panel.style.transform = '';
                if (!cancel && g.dy > Math.min(90, panel.offsetHeight * 0.3)) close();
            };
            z.addEventListener('pointerup', (e) => end(e, false));
            z.addEventListener('pointercancel', (e) => end(e, true));
            z.addEventListener('click', (e) => { if (swiped) { e.stopPropagation(); e.preventDefault(); } }, true);
        });
    }
    // Панель и окно передачи записаны в месте П (rpg-fixes.js, __rpgPanel): «назад» телефона снимает их, а не уводит из игры, и при
    // открытых читах или «Подсказках» они не встают друг на друга. over — лежит поверх игры, картинке двигаться незачем: на
    // компьютере это окошко под ⚙, на телефоне лёжа — низкая полоса с шарами или фразами. Полоса справа и шторка стоя место берут:
    // картинка сдвигается или уходит в пустоту над собой, и героя с запиской видно
    function lockOpen(entry) {
        const l = window.__rpgPanel;
        if (l) l.open(entry);
    }
    function lockShut(owner, leave) {
        const l = window.__rpgPanel;
        if (l && l.top() === owner) l.back(); else leave();
    }
    function nearHide() {
        near.open = false;
        near.at = '';
        blk.ask = '';
        near.el.classList.remove('_open');
        if (btn) btn.classList.remove('_open');
    }
    function closeNear() { if (near.open) lockShut('near', nearHide); }
    // Какая вкладка первой: названная, иначе последняя за эту игру, иначе «Шары» (нет листа шаров — «Фразы»)
    function openNear(tab) {
        if (!nearAvail()) return;
        buildNear();
        const list = tabsNow();
        near.el.classList.toggle('_sheet', coarse());
        near.sig = '';
        const id = [tab, near.last, 'b', 'p'].find((x) => x && list.some((t) => t.id === x));
        const was = near.open;
        near.open = true;
        near.el.classList.add('_open');
        if (btn) btn.classList.add('_open');
        if (id) selectTab(id);
        // Уже открыта, зовут другую вкладку — место за ней: второй раз занять значило бы закрыть саму себя
        if (was) return;
        lockOpen({ owner: 'near', leave: nearHide, h: nearHigh(), corner: () => (nearAt() === 'win' ? near.el.offsetWidth + 12 : 0), over: () => nearAt() === 'win' || (nearAt() === 'low' && !window.__rpgPanel.sheet()), slot: () => (nearAt() === 'low' ? null : near.slot) });
    }
    function nearToggle(tab) { if (near.open) closeNear(); else openNear(tab); }
    // Кнопка на телефоне — только пока «Рядом» доступно; панель и кнопка сами уходят, когда слой выключился или карта сменилась на не-карту
    function nearButton() {
        if (btn || !coarse()) return;
        nearCss();
        btn = kid('button');
        btn.type = 'button';
        btn.id = '_near_btn';
        btn.setAttribute('aria-label', Tx('nearby'));
        btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="10" r="2.6"/><path d="M3.5 19c.5-2.8 2.3-4.3 4.5-4.3s4 1.5 4.5 4.3"/><path d="M13 4h8v6h-3.5L15 12.5V10h-2z"/></svg>';
        btn.addEventListener('click', (e) => { loud(e); nearToggle(); });
        ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchmove', 'touchend', 'contextmenu'].forEach((t) => btn.addEventListener(t, (e) => { e.stopPropagation(); if (t === 'mousedown' || t === 'contextmenu') e.preventDefault(); }, { passive: !(t === 'mousedown' || t === 'contextmenu') }));
        (document.getElementById('_sys_menu_container') || document.body).appendChild(btn);
    }
    function nearUi() {
        fitTick();
        // «Скрыть» (H): картинки закрыты, значит и панели с кнопкой нет — и плашка про нового человека ждёт
        const hid = !!(window.__rpgPanic && window.__rpgPanic.isOn());
        const avail = nearAvail() && !hid;
        if (avail) nearButton();
        if (btn) btn.classList.toggle('_show', avail);
        if (!avail) closeNear();
        else if (near.open) {
            // Вкладка пропала (в игре нет шаров) — переходим на ближайшую; иначе только обновляем
            const list = tabsNow();
            if (!list.some((t) => t.id === near.tab)) { if (list[0]) selectTab(list[0].id); } else { drawTabs(); renderTab(false); }
        }
        // Телефон повернули или сбоку открыли панель — столбик с просьбой встаёт заново
        if (document.getElementById('_trade_card')) noteStack();
        joinTick();
        statusTick();
    }


    // ---- Передача предметов ----
    // Человек выбирает того, кто рядом, и предмет; тот видит просьбу и отвечает. Сделку ведёт сервер (routes/ghosts.js): сначала игра
    // дарителя убирает предмет (loseItem), и только после её «убрано» игра получателя добавляет его (gainItem); не вышло на втором
    // шаге — предмет возвращается. Это обычные вызовы игры, в сейв мы ничего своего не пишем — меняются только числа предметов.
    // Названия берём из своих данных игры ($dataItems…), ники и названия рисуем как текст (textContent), не как разметку
    const TRADE_RANGE = 3;         // клеток до человека, с которым можно меняться
    const TRADE_MAX = 99;
    const TRADE_WATCH_MS = 20000;  // итога нет дольше — спросить у сервера (ответ мог потеряться в сети)
    const trade = {
        out: null,                 // моё предложение: { offerId, name, k, id, n, taken }
        in: null,                  // входящее: { offerId, name, k, id, n, accepted }
        pending: new Map(),        // номер → { k, id, n, at }: убрал у себя, итога ещё нет
        gained: new Map(),         // номер → { k, id, n, at }: добавил себе, итога ещё нет
        res: '', resT: 0,
    };
    const TXT_ = () => window.__rpgGhostsText || {};
    const Tx = (k, ...a) => { const v = TXT_()[k]; return typeof v === 'function' ? v(...a) : v || ''; };
    const DATA_OF = { i: '$dataItems', w: '$dataWeapons', a: '$dataArmors' };
    function itemOf(k, id) {
        const d = DATA_OF[k] && window[DATA_OF[k]];
        const it = d && Number.isInteger(id) && id > 0 ? d[id] : null;
        return it && typeof it.name === 'string' && it.name ? it : null;
    }
    // Ключевые предметы и всё, что автор игры пометил в заметке тегом <no trade>, не передаём
    const tradable = (k, it) => !(k === 'i' && it.itypeId === 2) && !/<\s*no[\s_-]*trade\s*>/i.test(it.note || '');
    const labelOf = (k, id, n) => { const it = itemOf(k, id); return (it ? it.name : '?') + (n > 1 ? ` ×${n}` : ''); };
    // Что есть в сумке отряда: предметы, оружие, броня. Надетое — не в сумке (это у героев), поэтому его тут и нет
    function haveList() {
        const out = [];
        for (const [k, list] of [['i', $gameParty.items()], ['w', $gameParty.weapons()], ['a', $gameParty.armors()]]) {
            for (const it of list) {
                if (!it || !it.name || !tradable(k, it)) continue;
                const n = Math.min(TRADE_MAX, $gameParty.numItems(it));
                if (n > 0) out.push({ k, id: it.id, name: it.name, n });
            }
        }
        return out;
    }
    const room = (it, n) => $gameParty.maxItems(it) - $gameParty.numItems(it) >= n;
    function nearby() {
        const px = $gamePlayer._realX, py = $gamePlayer._realY;
        return [...G.peers.values()].filter((p) => p.c && p.name && Math.hypot(p.x - px, p.y - py) <= TRADE_RANGE);
    }
    function tradeAvail() {
        try { return baseAvail() && !trade.out && nearby().length > 0; } catch (e) { return false; }
    }

    // Сервер сказал убрать предмет: убираем, только если это наше предложение и предмет ещё есть. Ответ — «убрано» или «нет»
    function tradeTake(d) {
        let ok = false;
        try {
            const it = itemOf(d.k, d.id), o = trade.out;
            if (it && o && o.offerId === d.offerId && o.k === d.k && o.id === d.id && o.n === d.n && tradable(d.k, it) && !trade.pending.has(d.offerId) && $gameParty.numItems(it) >= d.n) {
                $gameParty.loseItem(it, d.n, false);
                trade.pending.set(d.offerId, { k: d.k, id: d.id, n: d.n, at: performance.now() });
                ok = true;
            }
        } catch (e) { fail(e); }
        if (trade.out && trade.out.offerId === d.offerId) trade.out.taken = true;
        send({ what: 'taken', offerId: d.offerId, ok });
        tradeCard();
    }
    // Сервер сказал добавить: только то, что человек сам принял, и только если поместится. Ответ — «добавлено» или «нет» (и почему)
    function tradeGive(d) {
        let ok = false, why = '';
        try {
            const it = itemOf(d.k, d.id), i = trade.in;
            if (it && i && i.accepted && i.offerId === d.offerId && i.k === d.k && i.id === d.id && i.n === d.n && !trade.gained.has(d.offerId)) {
                if (room(it, d.n)) {
                    $gameParty.gainItem(it, d.n, false);
                    trade.gained.set(d.offerId, { k: d.k, id: d.id, n: d.n, at: performance.now() });
                    ok = true;
                } else why = 'full';
            }
        } catch (e) { fail(e); }
        send({ what: 'given', offerId: d.offerId, ok, why });
    }
    function tradeIncoming(d) {
        const n = d && d.n;
        if (!d || typeof d.offerId !== 'string') return;
        if (trade.in || !itemOf(d.k, d.id) || !Number.isInteger(n) || n < 1 || n > TRADE_MAX) { send({ what: 'answer', offerId: d.offerId, yes: false }); return; }
        trade.in = { offerId: d.offerId, name: String(d.name || '?').slice(0, 40), k: d.k, id: d.id, n, accepted: false };
        tradeCard();
    }
    function tradeAnswer(yes) {
        const i = trade.in;
        if (!i || i.accepted) return;
        let fits = false;
        try { const it = itemOf(i.k, i.id); fits = !!it && room(it, i.n); } catch (e) { fail(e); }
        i.accepted = yes && fits;
        send({ what: 'answer', offerId: i.offerId, yes: yes && fits, full: yes && !fits });
        // Отказ закрывает просьбу сразу; «не помещается» — когда придёт итог (там есть что сказать)
        if (!yes) trade.in = null;
        tradeCard();
    }
    function tradeAck(d) {
        const o = trade.out;
        if (!o || o.offerId) return;
        if (d.ok && typeof d.offerId === 'string') { o.offerId = d.offerId; return; }
        trade.out = null;
        tradeNote(Tx(d.error === 'far' ? 'trade_far' : d.error === 'busy' ? 'trade_busy' : d.error === 'slow' ? 'trade_slow' : 'trade_err'));
    }
    function tradeWithdraw() {
        if (!trade.out) return;
        trade.out = null;
        send({ what: 'cancel' });
        tradeCard();
    }
    // Итог сделки у обеих сторон. Не «done» — всё, что уже успели сделать у себя, откатываем: даритель получает убранное обратно,
    // получатель отдаёт добавленное. Повторный итог ничего не меняет (записи по номеру уже убраны)
    function tradeResult(d) {
        const id = d && d.offerId, r = d && d.r;
        if (typeof id !== 'string') return;
        const pend = trade.pending.get(id), gain = trade.gained.get(id);
        const out = trade.out && trade.out.offerId === id ? trade.out : null;
        const inn = trade.in && trade.in.offerId === id ? trade.in : null;
        const done = r === 'done';
        try {
            if (pend) { trade.pending.delete(id); if (!done) $gameParty.gainItem(itemOf(pend.k, pend.id), pend.n, false); }
            if (gain) { trade.gained.delete(id); if (!done) $gameParty.loseItem(itemOf(gain.k, gain.id), gain.n, false); }
        } catch (e) { fail(e); }
        if (out) trade.out = null;
        if (inn) trade.in = null;
        const src = pend || gain || out || inn;
        if (!src) return;
        const who = String(d.name || '?').slice(0, 40);
        const what = labelOf(src.k, src.id, src.n);
        let line = '';
        if (pend || out) {
            line = { done: Tx('trade_done_out', who, what), declined: Tx('trade_declined', who), expired: Tx('trade_expired_out'), lacks: Tx('trade_lacks'), full: Tx('trade_full_out', who), gone: Tx('trade_gone', who), cancel: pend ? Tx('trade_failed') : '' }[r] || '';
            if (pend && !done && line) line += ' ' + Tx('trade_back');
        } else {
            line = { done: Tx('trade_done_in', who, what), expired: Tx('trade_expired_in'), full: Tx('trade_full_in'), lacks: Tx('trade_cancelled'), gone: Tx('trade_cancelled'), cancel: Tx('trade_cancelled') }[r] || '';
        }
        tradeNote(line);
    }
    // Карточки без шага с предметом (ещё не убрали и не добавили) закрываем: сервер их закрыл при обрыве, откатывать у игры нечего.
    // Те, где предмет уже тронут, ждут итога — про них спросит tradeWatch
    function tradeReset() {
        const i = trade.in, o = trade.out;
        if (o && !(o.offerId && trade.pending.has(o.offerId))) trade.out = null;
        if (i && !trade.gained.has(i.offerId)) trade.in = null;
        if (trade.out !== o || trade.in !== i) tradeCard();
    }
    // Итог не пришёл (сеть, переподключение): спрашиваем у сервера, чем кончилось
    function tradeWatch() {
        const now = performance.now();
        for (const m of [trade.pending, trade.gained]) for (const [id, e] of m) if (now - e.at > TRADE_WATCH_MS) { e.at = now; send({ what: 'check', offerId: id }); }
    }

    // ---- Окна передачи: карточка сверху (просьба, ожидание, итог) и выбор человека и предмета ----
    const kid = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
    const tbtn = (text, fn, main) => { const b = kid('button', '_t_btn' + (main ? ' _main' : ''), text); b.type = 'button'; b.addEventListener('click', (e) => { e.stopPropagation(); fn(); }); return b; };
    // Крестик — общий для всех окон поверх игры (rpg-fixes.js, UI_LOOK)
    const crossBtn = (fn) => {
        const x = kid('button', '_mk_x');
        x.type = 'button';
        x.setAttribute('aria-label', Tx('close'));
        x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
        x.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
        return x;
    };
    // Касания и колесо — не игре; тот же список, что у меню ⚙ (rpg-fixes.js): наши окна стоят в body сами по себе
    const shield = (el) => ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'mousedown', 'mousemove', 'mouseup', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'wheel', 'click', 'contextmenu'].forEach((t) => el.addEventListener(t, (e) => { e.stopPropagation(); if (t === 'mousedown' || t === 'contextmenu') e.preventDefault(); }, { passive: !(t === 'mousedown' || t === 'contextmenu') }));
    function tradeCss() {
        if (document.getElementById('_trade_css')) return;
        const st = document.createElement('style');
        st.id = '_trade_css';
        st.textContent = `
            /* Место по высоте даёт столбик сообщений (rpg-fixes.js, stackCol): под плашкой цели, а записка и короткие сообщения — под ней */
            #_trade_card { position: fixed; top: 15px; left: var(--rpg-cx, 50%); transform: translateX(-50%); z-index: 2147483622; width: min(380px, calc(var(--rpg-aw, 100vw) - 24px)); display: flex; flex-direction: column; gap: 6px; font: 400 14px/1.4 var(--mk-font, system-ui, sans-serif); color: var(--mk-text, #e8dfc8); }
            #_trade_card ._t_pane { padding: 10px 12px; border-radius: var(--mk-radius-lg, 12px); background: var(--mk-bg-card, #171512); border: 1px solid var(--mk-line-window, rgba(232,210,160,0.14)); box-shadow: 0 12px 32px rgba(0,0,0,0.55); }
            #_trade_card ._t_bar { display: flex; gap: 8px; margin-top: 8px; }
            ._t_btn { flex: 1; min-height: 44px; padding: 0 14px; border-radius: var(--mk-radius-sm, 6px); border: 1px solid var(--mk-gold-line, rgba(201,168,76,0.3)); background: none; color: var(--mk-text, #e8dfc8); font: 500 14px/1 var(--mk-font, system-ui, sans-serif); cursor: pointer; touch-action: manipulation; }
            ._t_btn._main { border-color: var(--mk-gold, #c9a84c); background: var(--mk-gold, #c9a84c); color: var(--mk-bg-deep, #080706); }
            ._t_btn._main:not(:disabled):active { background: var(--mk-gold-light, #e0bf66); border-color: var(--mk-gold-light, #e0bf66); }
            @media (hover: hover) { ._t_btn._main:not(:disabled):hover { background: var(--mk-gold-light, #e0bf66); border-color: var(--mk-gold-light, #e0bf66); } }
            ._t_btn:not(._main):not(:disabled):active, #_trade ._t_row:active { border-color: var(--mk-gold-line-strong, rgba(201,168,76,0.6)); background: var(--mk-gold-fill, rgba(201,168,76,0.08)); }
            ._t_btn:disabled { opacity: 0.4; cursor: default; }
            ._t_btn:focus-visible, ._t_row:focus-visible, #_trade ._mk_x:focus-visible { outline: 2px solid var(--mk-gold, #c9a84c); outline-offset: -2px; }
            @media (hover: hover) { ._t_btn:not(:disabled):hover, ._t_row:hover { border-color: var(--mk-gold-line-strong, rgba(201,168,76,0.6)); background: var(--mk-gold-fill, rgba(201,168,76,0.08)); } }
            #_trade { position: fixed; inset: 0; z-index: 2147483623; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.55); touch-action: manipulation; font: 400 14px/1.4 var(--mk-font, system-ui, sans-serif); color: var(--mk-text, #e8dfc8); }
            #_trade ._t_panel { width: min(400px, calc(100vw - 24px)); max-height: min(560px, calc(100dvh - 24px)); display: flex; flex-direction: column; box-sizing: border-box; border-radius: var(--mk-radius-lg, 12px); background: var(--mk-bg-card, #171512); border: 1px solid var(--mk-line-window, rgba(232,210,160,0.14)); box-shadow: 0 12px 32px rgba(0,0,0,0.55); }
            /* Шапка — как у «Подсказок»; длинное имя в заголовке — второй строкой, а не многоточием */
            #_trade ._t_head { flex: none; display: flex; align-items: center; gap: 10px; box-sizing: border-box; min-height: 64px; padding: 10px 12px 10px 20px; border-bottom: 1px solid var(--mk-hair, rgba(232,210,160,0.10)); }
            #_trade ._t_title { flex: 1; min-width: 0; color: var(--mk-gold-light, #e0bf66); font: 600 22px/1.1 var(--mk-font, system-ui, sans-serif); overflow-wrap: anywhere; }
            #_trade ._t_body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 6px; }
            #_trade ._t_h { padding: 10px 8px 4px; color: var(--mk-text-dim, #b6aa8f); font-size: 13px; }
            #_trade ._t_row { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 44px; padding: 0 10px; box-sizing: border-box; border: 1px solid transparent; border-radius: var(--mk-radius-sm, 6px); background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; touch-action: manipulation; }
            #_trade ._t_row[aria-pressed="true"] { border-color: var(--mk-gold-line-strong, rgba(201,168,76,0.6)); background: var(--mk-gold-fill, rgba(201,168,76,0.08)); color: var(--mk-gold-light, #e0bf66); }
            #_trade ._t_name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
            #_trade ._t_n { flex: none; color: var(--mk-text-dim, #b6aa8f); }
            #_trade ._t_empty { margin: 0; padding: 18px 12px; color: var(--mk-text-dim, #b6aa8f); text-align: center; }
            #_trade ._t_foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 10px calc(8px + env(safe-area-inset-bottom)); border-top: 1px solid var(--mk-hair, rgba(232,210,160,0.10)); }
            #_trade ._t_foot[hidden] { display: none; }
            #_trade ._t_sel { flex: 1 1 100%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
            #_trade ._t_qty { display: flex; align-items: center; gap: 4px; }
            #_trade ._t_qty ._t_btn { flex: none; width: 44px; padding: 0; }
            #_trade ._t_qn { min-width: 34px; text-align: center; font-variant-numeric: tabular-nums; }
            #_trade ._t_foot ._t_go { flex: 1; }
            /* Телефон: шторка снизу, золотая полоска сверху — как у «Рядом» */
            #_trade._sheet { align-items: flex-end; }
            #_trade._sheet ._t_panel { width: 100%; max-height: 80dvh; border-width: 1px 0 0; border-radius: 12px 12px 0 0; position: relative; padding-top: 14px; }
            #_trade._sheet ._t_panel::before { content: ''; position: absolute; top: 8px; left: 50%; width: 44px; height: 4px; margin-left: -22px; border-radius: 2px; background: var(--mk-gold-line-strong, rgba(201,168,76,0.6)); }
            #_trade ._t_grip { display: none; position: absolute; top: 0; left: 0; right: 0; height: 14px; z-index: 1; touch-action: none; cursor: grab; }
            #_trade._sheet ._t_grip { display: block; }
            #_trade._sheet ._t_head { min-height: 52px; padding: 4px 12px 4px 16px; touch-action: none; }
            /* Телефон лёжа: высоты почти нет, шторка на весь экран не годится — окно по центру, своя прокрутка внутри; полоску сверху не рисуем */
            @media (max-height: 500px) and (orientation: landscape) {
                #_trade._sheet { align-items: center; }
                #_trade._sheet ._t_panel { width: min(440px, calc(100vw - max(24px, env(safe-area-inset-left)) - max(24px, env(safe-area-inset-right)))); max-height: calc(100dvh - 16px); border-width: 1px; border-radius: var(--mk-radius-lg, 12px); padding-top: 0; }
                #_trade._sheet ._t_panel::before, #_trade._sheet ._t_grip { display: none; }
                /* Не шире, чем помещается между краем и рядом «Рядом» ⌨ ⚙: на узком экране карточка иначе ушла бы под него, на картинку */
                #_trade_card { width: min(380px, calc(var(--rpg-aw, 100vw) - 24px), calc(100vw - 348px)); max-height: calc(100dvh - 30px); overflow-y: auto; }
            }
        `;
        document.head.appendChild(st);
    }
    function tradeNote(text) {
        clearTimeout(trade.resT);
        trade.res = text || '';
        if (text) trade.resT = setTimeout(() => { trade.res = ''; tradeCard(); }, 5000);
        tradeCard();
    }
    // Просьба ждёт ответа или открыт выбор предмета: карточка записки и плашка о новом человеке рядом не встают (noteCard, joinTick)
    const tradeBusy = () => !!(trade.in || trade.out || document.getElementById('_trade'));
    function tradeCard() {
        let card = document.getElementById('_trade_card');
        const i = trade.in, o = trade.out;
        if (!i && !o && !trade.res) { if (card) { card.remove(); noteStack(); } return; }
        tradeCss();
        if (!card) {
            card = kid('div');
            card.id = '_trade_card';
            card.setAttribute('role', 'status');
            shield(card);
            document.body.appendChild(card);
        }
        card.textContent = '';
        const pane = (text, buttons) => {
            const p = kid('div', '_t_pane');
            p.appendChild(kid('div', '_t_text', text));
            if (buttons.length) { const bar = kid('div', '_t_bar'); buttons.forEach((b) => bar.appendChild(b)); p.appendChild(bar); }
            card.appendChild(p);
        };
        if (i) pane(Tx('trade_ask', i.name, labelOf(i.k, i.id, i.n)), i.accepted ? [] : [tbtn(Tx('trade_take'), () => tradeAnswer(true), true), tbtn(Tx('trade_no'), () => tradeAnswer(false))]);
        if (o) pane(Tx('trade_wait', o.name), o.taken ? [] : [tbtn(Tx('trade_withdraw'), tradeWithdraw)]);
        if (trade.res) pane(trade.res, []);
        noteStack();
    }
    const tradeKeys = (e) => {
        if (e.type === 'keydown' && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); tradeClose(); return; }
        // Пока окно открыто, клавиши не идут игре (иначе стрелки уводят героя); Tab остаётся для кнопок
        if (e.key !== 'Tab') e.stopImmediatePropagation();
    };
    function tradeHide() {
        const ov = document.getElementById('_trade');
        if (ov) ov.remove();
        window.removeEventListener('keydown', tradeKeys, true);
        window.removeEventListener('keyup', tradeKeys, true);
    }
    const tradeClose = () => lockShut('trade', tradeHide);
    // id — человек, выбранный на вкладке «Передать»: сразу к выбору предмета
    function tradeOpen(id) {
        if (!tradeAvail()) return;
        tradeCss();
        tradeClose();
        const ov = kid('div', coarse() ? '_sheet' : '');
        ov.id = '_trade';
        const panel = kid('div', '_t_panel');
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-modal', 'true');
        const head = kid('div', '_t_head'), title = kid('div', '_t_title');
        panel.setAttribute('aria-labelledby', '_trade_title');
        title.id = '_trade_title';
        head.append(title, crossBtn(tradeClose));
        const grip = kid('div', '_t_grip');
        panel.appendChild(grip);
        swipeDown(panel, [grip, head], tradeClose, () => ov.classList.contains('_sheet'));
        const body = kid('div', '_t_body'), foot = kid('div', '_t_foot');
        foot.hidden = true;
        panel.append(head, body, foot);
        ov.appendChild(panel);
        shield(ov);
        ov.addEventListener('click', (e) => { if (e.target === ov) tradeClose(); });
        document.body.appendChild(ov);
        window.addEventListener('keydown', tradeKeys, true);
        window.addEventListener('keyup', tradeKeys, true);
        // Телефон лёжа: окно накрывает и кнопки угла, поэтому «Играть вместе» рамки — в самый угол (corner), а не левее них: там оно лежало
        // на краю окна
        lockOpen({ owner: 'trade', leave: tradeHide, over: () => true, corner: () => (window.innerHeight < 500 ? 1 : 0) });

        const pickWho = (list) => {
            title.textContent = Tx('trade_to');
            body.textContent = '';
            for (const p of list) {
                const b = kid('button', '_t_row');
                b.type = 'button';
                b.appendChild(kid('span', '_t_name', p.name));
                b.addEventListener('click', (e) => { e.stopPropagation(); pickWhat(p); });
                body.appendChild(b);
            }
        };
        const pickWhat = (peer) => {
            let items = [];
            try { items = haveList(); } catch (e) { fail(e); }
            title.textContent = Tx('trade_what', peer.name);
            body.textContent = '';
            foot.hidden = true;
            if (!items.length) { body.appendChild(kid('p', '_t_empty', Tx('trade_none'))); return; }
            let sel = null, qty = 1;
            const rows = new Map();
            const selName = kid('div', '_t_sel'), qn = kid('span', '_t_qn');
            const minus = tbtn('−', () => { qty = Math.max(1, qty - 1); refresh(); });
            const plus = tbtn('+', () => { qty = Math.min(sel.n, qty + 1); refresh(); });
            minus.setAttribute('aria-label', Tx('trade_less'));
            plus.setAttribute('aria-label', Tx('trade_more'));
            const go = tbtn(Tx('trade_offer'), () => {
                if (!sel) return;
                trade.out = { offerId: null, name: peer.name, k: sel.k, id: sel.id, n: qty, taken: false };
                send({ what: 'offer', to: peer.id, k: sel.k, id: sel.id, n: qty });
                tradeClose();
                tradeCard();
            }, true);
            go.classList.add('_t_go');
            const qtyBox = kid('div', '_t_qty');
            qtyBox.append(minus, qn, plus);
            foot.append(selName, qtyBox, go);
            const refresh = () => {
                foot.hidden = !sel;
                if (!sel) return;
                selName.textContent = sel.name;
                qn.textContent = String(qty);
                minus.disabled = qty <= 1;
                plus.disabled = qty >= sel.n;
                for (const [it, b] of rows) b.setAttribute('aria-pressed', String(it === sel));
            };
            for (const [k, label] of [['i', 'trade_items'], ['w', 'trade_weapons'], ['a', 'trade_armors']]) {
                const list = items.filter((it) => it.k === k);
                if (!list.length) continue;
                body.appendChild(kid('div', '_t_h', Tx(label)));
                for (const it of list) {
                    const b = kid('button', '_t_row');
                    b.type = 'button';
                    b.setAttribute('aria-pressed', 'false');
                    b.append(kid('span', '_t_name', it.name), kid('span', '_t_n', '×' + it.n));
                    b.addEventListener('click', (e) => { e.stopPropagation(); sel = it; qty = 1; refresh(); });
                    rows.set(it, b);
                    body.appendChild(b);
                }
            }
        };
        const list = nearby();
        const chosen = id && list.find((p) => p.id === id);
        if (chosen) pickWhat(chosen); else if (list.length === 1) pickWhat(list[0]); else pickWho(list);
    }

    // ---- Записки на карте ----
    // Записка — клетка, на которой человек сам нажал «Оставить здесь», номер шаблона и номер слова. Текста у неё нет: каждый читает её
    // на своём языке (rpg-fixes.js, UI_TEXT note_*). Ходит по HTTP на сервер игр (/notes/<ключ>/<игра>, routes/play.js), а не по сокету:
    // сервер знает человека по ключу сессии и проверяет, что игра ему открыта, а путь героя по-прежнему нигде не лежит. Записок
    // нет и оставить нельзя, когда призраки выключены, игра скрыта от других или нажата H — те же условия, что у слоя (noteLive).
    // Знак и карточка — не Game_* и не события: в сейв они не попадают и плагины, которые перебирают события, их не видят
    const NOTE_R = 4;              // знак видно в четырёх клетках от героя
    const CARD_R = 1;              // карточка — на клетке записки и рядом с ней
    const NOTE_KEEP_MS = 5 * 60e3; // список карты держим пять минут: вернулись на ту же карту — не спрашиваем сервер заново
    const NOTE_RES_MS = 2500;      // итог («оставлена», «убрана», ошибка) живёт в месте карточки столько
    const NOTE_RETRY_MS = 3000;
    const NOTE_ERR_MAX = 3;        // три сетевых ошибки подряд — пауза NOTE_ERR_PAUSE, потом пробуем снова (один сбой на старте не гасит записки на весь сеанс)
    const NOTE_ERR_PAUSE = 60e3;
    const NOTE_REFRESH_MS = 2 * 60e3; // на одной карте список перечитываем раз в две минуты: чужие записки появляются, пока человек не уходит с неё
    const NOTE_SPOIL = new Set([17, 18]);          // слова «сцена» и «концовка»: при «Без спойлеров» такие записки не рисуем
    const NOTE_NEEDS_WORD = new Set([1, 2, 3, 4, 5]); // у остальных шаблонов слова нет (как NEEDS_WORD в services/mapNotes.js)
    const NOSPOIL = (() => { try { return new URLSearchParams(location.search).get('nospoil') === '1'; } catch (e) { return false; } })();
    const N = {
        cache: new Map(),    // отпечаток карты → { at, list }: list — тот же массив, что в N.list (правим его на месте)
        fp: '', list: [],    // для какой карты загружено и что на ней
        loading: false, errors: 0, retryAt: 0, at: 0,
        sel: { t: 1, w: 0 }, // что выбрано во вкладке; живёт, пока открыта игра
        busy: false,         // «Оставить» отправлено, ответа нет
        pend: '',            // номер записки, на которую «Помогло» или «Убрать» ушло и ответа нет
        res: null,           // { text, until }
        bmp: null,
    };
    const notesBase = () => (window.__RPG && window.__RPG.notes && window.__RPG.id ? `${window.__RPG.notes}/${encodeURIComponent(window.__RPG.id)}` : '');
    const notesHidden = () => !!(window.__rpgPanic && window.__rpgPanic.isOn());
    // Записки показываем и принимаем, только пока слой в комнате этой карты: тут и «призраки выключены», и «скрыто (H)»
    function noteLive() {
        if (!G.on || G.broken || !onMap() || notesHidden() || !notesBase() || !N.fp) return false;
        const fp = fpOf();
        return !!fp && fp === N.fp && fp === G.fp;
    }
    const notesAvail = () => G.on && !G.broken && !!notesBase() && !notesHidden();
    // Герой свободно ходит: ни события, ни реплики, ни переноса
    const noteWalking = () => { try { return onMap() && !$gameMap.isEventRunning() && !$gameMessage.isBusy() && !$gamePlayer.isTransferring(); } catch (e) { return false; } };
    const noteStack = () => { try { if (window.__rpgStack) window.__rpgStack(); } catch (e) { /* столбика нет */ } };
    function noteText(t, w, preview) {
        const tpl = (Tx('note_tpl') || [])[t - 1];
        if (typeof tpl !== 'string') return '';
        const word = w ? (Tx('note_words') || [])[w - 1] || '' : '';
        if (word) return tpl.replace('{w}', word);
        return preview ? tpl.replace('{w}', '…') : tpl.replace(/:\s*\{w\}/, '');
    }
    const noteWho = () => (window.__RPG && window.__RPG.who ? String(window.__RPG.who).replace(/[^a-zA-Z0-9_-]/g, '') : '') || 'owner';
    // «Подписать именем» помним для человека на этом устройстве: хранилище страницы игры общее у всех, кто сидит в одном браузере
    const namedKey = () => '_rpg_note_named:' + noteWho();
    const namedGet = () => { try { return localStorage.getItem(namedKey()) === '1'; } catch (e) { return false; } };
    const namedSet = (on) => { try { localStorage.setItem(namedKey(), on ? '1' : '0'); } catch (e) { /* без хранилища */ } };
    function noteCall(method, url, body) {
        const opt = { method, cache: 'no-store' };
        if (body) { opt.headers = { 'Content-Type': 'application/json' }; opt.body = JSON.stringify(body); }
        return fetch(url, opt).then((r) => r.json().catch(() => ({})).then((j) => ({ s: r.status, j })));
    }
    const noteShown = (n) => !!n && !(NOSPOIL && NOTE_SPOIL.has(n.w));

    // Сеть молчит — слой не падает и призраков не выключает: записок просто нет
    function notesLoad(fp, refresh) {
        if (N.loading) return;
        const now = performance.now();
        const c = N.cache.get(fp);
        if (!refresh && c && now - c.at < NOTE_KEEP_MS) { N.fp = fp; N.list = c.list; return; }
        if (now < N.retryAt) return;
        N.loading = true;
        const fail1 = () => { N.loading = false; N.errors++; N.retryAt = performance.now() + (N.errors >= NOTE_ERR_MAX ? NOTE_ERR_PAUSE : NOTE_RETRY_MS); };
        noteCall('GET', `${notesBase()}?fp=${encodeURIComponent(fp)}${NOSPOIL ? '&nospoil=1' : ''}`).then(({ s, j }) => {
            if (s !== 200 || !j || !Array.isArray(j.notes)) { fail1(); return; }
            N.loading = false;
            N.errors = 0;
            const list = j.notes.filter((n) => n && Number.isInteger(n.x) && Number.isInteger(n.y) && typeof n.id === 'string' && noteShown(n));
            N.cache.set(fp, { at: performance.now(), list });
            // Пока шёл ответ, герой мог уйти на другую карту: список ляжет в кэш, а нужная карта попросится следующим тактом
            if (G.on && !G.broken && G.fp === fp) { N.fp = fp; N.list = list; }
        }, fail1);
    }
    function notesTick() {
        if (!G.on || G.broken || !onMap() || !notesBase()) return;
        const now = performance.now();
        if (now - N.at < SEND_MS) return;
        N.at = now;
        // Грузим только когда комната этой карты принята сервером: невидимому и скрывшему игру комната отказывает, и записок ему нет
        if (G.joining || !G.fp || notesHidden() || $gamePlayer.isTransferring()) return;
        const fp = fpOf();
        if (!fp || fp !== G.fp) return;
        if (fp !== N.fp) notesLoad(fp);
        else { const c = N.cache.get(fp); if (c && now - c.at > NOTE_REFRESH_MS) notesLoad(fp, true); }
    }
    // Ушли с карты или из комнаты: список этой карты при возвращении возьмём из кэша или спросим заново
    function notesLeave() { N.fp = ''; N.list = []; }
    // Слой выключили или он сломался: ни знаков, ни карточки, ни кэша (включат снова — спросим сервер заново)
    function notesReset() {
        N.cache.clear();
        N.fp = ''; N.list = []; N.errors = 0; N.retryAt = 0; N.res = null; N.busy = false; N.pend = '';
        const el = document.getElementById('_map_note');
        if (el) el.remove();
        noteStack();
    }

    // Знак на клетке: золотой ромб 24×24 с тёмной серединой и светлой верхней гранью, рисуется один раз кодом
    function signBitmap() {
        if (N.bmp) return N.bmp;
        const b = new Bitmap(24, 24);
        for (let y = 0; y < 24; y++) {
            for (let x = 0; x < 24; x++) {
                const d = Math.abs(x - 11.5) + Math.abs(y - 11.5);
                if (d > 11) continue;
                b.fillRect(x, y, 1, 1, d < 11 ? '#5a4a1f' : y < 12 ? '#e0bf66' : '#c9a84c');
            }
        }
        N.bmp = b;
        return b;
    }
    // Каждый кадр карты: знаки в тайловой карте под героями (z = 1, номер выше номеров призраков). Закрыто (не live) — снимаем все
    function notesSync(ss) {
        if (!ss._tilemap) return;
        const shown = ss.__notes || (ss.__notes = new Map());
        const live = noteLive();
        const want = live ? new Set(N.list.map((n) => n.id)) : null;
        for (const [id, sp] of shown) {
            if (want && want.has(id)) continue;
            ss._tilemap.removeChild(sp);
            if (sp.destroy) sp.destroy({ children: true });
            shown.delete(id);
        }
        if (!live) return;
        const tw = $gameMap.tileWidth(), th = $gameMap.tileHeight();
        const calm = !$gameMap.isEventRunning();
        const px = $gamePlayer.x, py = $gamePlayer.y;
        let i = 0;
        for (const n of N.list) {
            let sp = shown.get(n.id);
            if (!sp) {
                sp = new Sprite(signBitmap());
                sp.anchor.x = 0.5;
                sp.anchor.y = 1;
                sp.z = 1;
                sp.spriteId = 2e6 + i;
                ss._tilemap.addChild(sp);
                shown.set(n.id, sp);
            }
            sp.visible = calm && Math.max(Math.abs(n.x - px), Math.abs(n.y - py)) <= NOTE_R;
            sp.x = $gameMap.adjustX(n.x) * tw + tw / 2;
            sp.y = $gameMap.adjustY(n.y) * th + th - 2;
            i++;
        }
    }

    function noteCss() {
        if (document.getElementById('_note_css')) return;
        tradeCss();
        const st = document.createElement('style');
        st.id = '_note_css';
        st.textContent = `
            /* Слоем ниже меню ⚙ и панелей: на телефоне карточка записки ложилась на «Момент» и «Перемотку» открытого меню */
            #_map_note { display: none; position: fixed; top: 15px; left: var(--rpg-cx, 50%); transform: translateX(-50%); width: max-content; max-width: min(calc(var(--rpg-aw, 100vw) - 24px), 420px); z-index: 2147483609; align-items: center; gap: 12px; font: 400 14px/1.35 var(--mk-font, system-ui, sans-serif); color: var(--mk-text, #e8dfc8); }
            #_map_note ._m_txt { flex: 1; min-width: 0; }
            #_map_note ._m_l1 { color: var(--mk-text, #e8dfc8); font-weight: 500; overflow-wrap: anywhere; }
            #_map_note ._m_l2 { display: flex; justify-content: space-between; gap: 12px; color: var(--mk-text-dim, #b6aa8f); font-size: 13px; }
            #_map_note ._m_l2 span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
            #_map_note ._t_btn { flex: none; min-width: 104px; }
            #_near ._n_nrow { position: sticky; top: -8px; z-index: 1; display: flex; align-items: center; gap: 8px; margin: -8px -8px 8px; padding: 8px; background: var(--mk-bg-raise, #1c1a17); border-bottom: 1px solid var(--mk-hair, rgba(232,210,160,0.10)); }
            #_near ._n_pv { flex: 1; min-width: 0; color: var(--mk-text, #e8dfc8); font-weight: 500; overflow-wrap: anywhere; }
            #_near ._n_nrow ._t_btn { flex: none; min-width: 120px; }
            #_near ._n_lab { margin: 8px 0 4px; color: var(--mk-text-dim, #b6aa8f); font-size: 13px; }
            #_near ._n_chips { display: flex; flex-wrap: wrap; gap: 6px; }
            #_near ._n_chip { min-height: 44px; padding: 0 16px; box-sizing: border-box; border-radius: var(--mk-radius-pill, 999px); border: 1px solid var(--mk-gold-line, rgba(201,168,76,0.3)); background: none; color: inherit; font: 400 14px/1.2 var(--mk-font, system-ui, sans-serif); cursor: pointer; touch-action: manipulation; }
            #_near ._n_chip[aria-pressed="true"] { border-color: var(--mk-gold-line-strong, rgba(201,168,76,0.6)); background: var(--mk-gold-fill, rgba(201,168,76,0.08)); color: var(--mk-gold-light, #e0bf66); }
            #_near ._n_chip:focus-visible, #_near ._n_toggle:focus-visible { outline: 2px solid var(--mk-gold, #c9a84c); outline-offset: -2px; }
            @media (hover: hover) { #_near ._n_chip:hover { border-color: var(--mk-gold-line-strong, rgba(201,168,76,0.6)); } }
            #_near ._n_toggle { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 44px; margin-top: 8px; padding: 0 2px; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; touch-action: manipulation; }
            /* Переключатель — как ._sys_switch в меню ⚙: 44×24, золотая рамка, включённый — тёмное золото */
            #_near ._n_sw { position: relative; flex: none; box-sizing: border-box; width: 44px; height: 24px; border-radius: 12px; background: rgba(255,255,255,0.12); border: 1px solid var(--mk-gold-line, rgba(201,168,76,0.3)); }
            #_near ._n_sw::after { content: ''; position: absolute; top: 2px; left: 2px; width: 18px; height: 18px; border-radius: 50%; background: var(--mk-text-dim, #b6aa8f); }
            #_near ._n_toggle[aria-checked="true"] ._n_sw { background: var(--mk-gold-dim, rgba(201,168,76,0.25)); border-color: var(--mk-gold, #c9a84c); }
            #_near ._n_toggle[aria-checked="true"] ._n_sw::after { transform: translateX(20px); background: var(--mk-gold-light, #e0bf66); }
            #_near ._n_sub { margin: 0 0 4px; color: var(--mk-text-dim, #b6aa8f); font-size: 13px; }
            #_near._sheet ._n_nrow { margin-top: -6px; background: var(--mk-bg-card, #171512); }
            @media (orientation: landscape) { #_near._side ._n_nrow { margin: -8px -12px 8px; padding: 8px 12px; } }
        `;
        document.head.appendChild(st);
    }

    // Карточка в столбике сообщений (rpg-fixes.js, stackCol): ближайшая записка, пока герой на её клетке или рядом и свободно ходит.
    // Итог действия («Записка оставлена», ошибка) занимает то же место на 2,5 с
    function nearestNote() {
        let best = null, bd = 1e9;
        const px = $gamePlayer.x, py = $gamePlayer.y;
        for (const n of N.list) {
            const dx = Math.abs(n.x - px), dy = Math.abs(n.y - py);
            if (Math.max(dx, dy) > CARD_R || !noteText(n.t, n.w)) continue;
            const d = Math.max(dx, dy) * 100 + dx + dy;
            if (d < bd) { best = n; bd = d; }
        }
        return best;
    }
    function noteRes(text) {
        N.res = { text, until: performance.now() + NOTE_RES_MS };
        noteCard();
    }
    function noteCard() {
        const live = noteLive();
        if (N.res && performance.now() >= N.res.until) N.res = null;
        const res = live ? N.res : null;
        const n = live && !res && noteWalking() && !tradeBusy() ? nearestNote() : null;
        let el = document.getElementById('_map_note');
        if (!res && !n) {
            if (el && el.style.display !== 'none') { el.style.display = 'none'; el._sig = ''; noteStack(); }
            return;
        }
        noteCss();
        if (!el) {
            el = kid('div', '_mk_plate');
            el.id = '_map_note';
            el.setAttribute('role', 'status');
            // Касания — не игре: иначе тап по «Помогло» повёл бы героя
            shield(el);
            document.body.appendChild(el);
        }
        const sig = res ? 'r:' + res.text : [n.id, n.n, n.me, n.mine, N.pend === n.id].join();
        const changed = el._sig !== sig || el.style.display === 'none';
        if (el._sig !== sig) {
            el._sig = sig;
            el.textContent = '';
            const txt = kid('div', '_m_txt');
            if (res) txt.appendChild(kid('div', '_m_l1', res.text));
            else {
                txt.appendChild(kid('div', '_m_l1', noteText(n.t, n.w)));
                const l2 = kid('div', '_m_l2');
                l2.appendChild(kid('span', '', n.mine ? Tx('note_yours') : n.by || Tx('note_someone')));
                if (n.n > 0) l2.appendChild(kid('span', '', Tx('note_helped', n.n)));
                txt.appendChild(l2);
            }
            el.appendChild(txt);
            if (!res) {
                const b = n.mine ? tbtn(Tx('note_remove'), () => noteRemove(n)) : tbtn(n.me ? Tx('note_marked') : Tx('note_help'), () => noteHelp(n), !n.me);
                b.disabled = (!n.mine && n.me) || N.pend === n.id;
                el.appendChild(b);
            }
        }
        el.style.display = 'flex';
        if (changed) noteStack();
    }
    function noteDrop(id) {
        const i = N.list.findIndex((x) => x.id === id);
        if (i >= 0) N.list.splice(i, 1);
    }
    function noteHelp(n) {
        if (N.pend) return;
        N.pend = n.id;
        noteCard();
        const done = () => { N.pend = ''; noteCard(); };
        noteCall('POST', `${notesBase()}/${encodeURIComponent(n.id)}/helped`).then(({ s, j }) => {
            if (s === 200 && Number.isInteger(j.n)) { n.n = j.n; n.me = true; done(); } else if (s === 409) { if (j.error === 'own') n.mine = true; else n.me = true; done(); } else if (s === 404) { noteDrop(n.id); done(); } else { done(); noteRes(Tx('note_err')); }
        }, () => { done(); noteRes(Tx('note_err')); });
    }
    function noteRemove(n) {
        if (N.pend) return;
        N.pend = n.id;
        noteCard();
        const done = () => { N.pend = ''; };
        noteCall('DELETE', `${notesBase()}/${encodeURIComponent(n.id)}`).then(({ s }) => {
            done();
            if (s === 200 || s === 404) { noteDrop(n.id); noteRes(Tx('note_removed')); } else noteRes(Tx('note_err'));
        }, () => { done(); noteRes(Tx('note_err')); });
    }

    // Оставить записку на своей клетке; в ответ — { note } или { error }. Своя вторая записка на той же клетке заменяет первую
    function noteLeave(box) {
        const { t } = N.sel;
        const needs = NOTE_NEEDS_WORD.has(t);
        const w = needs ? N.sel.w : 0;
        if (N.busy || !noteLive() || !noteWalking() || (needs && !w)) return;
        N.busy = true;
        noteTabPaint(box);
        const fp = fpOf(), x = $gamePlayer.x, y = $gamePlayer.y;
        const end = (text) => { N.busy = false; if (box.isConnected) noteTabPaint(box); noteRes(text); };
        noteCall('POST', notesBase(), { fp, x, y, t, w, named: namedGet() }).then(({ s, j }) => {
            if (s === 200 && j.note) {
                const nt = j.note;
                // Список мог смениться, пока шёл ответ (ушли на другую карту) — тогда записка в кэше, на карте её не рисуем
                const list = (N.cache.get(fp) || {}).list || (N.fp === fp ? N.list : null);
                if (list) {
                    const i = list.findIndex((o) => o.mine && o.x === nt.x && o.y === nt.y);
                    if (i >= 0) list.splice(i, 1);
                    if (noteShown(nt)) list.push(nt);
                }
                N.busy = false;
                closeNear();
                noteRes(Tx('note_left'));
                return;
            }
            const e = j && j.error;
            end(Tx(s === 403 ? 'note_hidden' : e === 'full-map' ? 'note_full_map' : e === 'full-game' ? 'note_full_game' : e === 'slow' && s !== 429 ? 'note_slow' : 'note_err'));
        }, () => end(Tx('note_err')));
    }
    // Почему «Оставить» не нажать (пусто — можно)
    function noteReason() {
        if (!fpOf()) return Tx('note_no_map');
        return noteWalking() ? '' : Tx('note_walk_only');
    }
    function noteTabBuild(box) {
        noteCss();
        const row = kid('div', '_n_nrow');
        box._pv = kid('div', '_n_pv');
        box._go = tbtn(Tx('note_leave'), () => noteLeave(box), true);
        row.append(box._pv, box._go);
        box._why = kid('p', '_n_note');
        const chips = (label, texts, pick) => {
            const wrap = kid('div');
            wrap.appendChild(kid('p', '_n_lab', label));
            const g = kid('div', '_n_chips');
            g.setAttribute('role', 'group');
            g.setAttribute('aria-label', label);
            const list = texts.map((text, i) => {
                const b = kid('button', '_n_chip', text);
                b.type = 'button';
                b.addEventListener('click', (e) => { loud(e); pick(i + 1); noteTabPaint(box); });
                g.appendChild(b);
                return b;
            });
            wrap.appendChild(g);
            return { wrap, list };
        };
        // Шаблон с местом под слово показываем без «: …» — слово выбирают ниже
        box._tpl = chips(Tx('note_what'), (Tx('note_tpl') || []).map((s) => s.replace(/:\s*\{w\}/, '')), (i) => { N.sel.t = i; });
        box._words = chips(Tx('note_word'), Tx('note_words') || [], (i) => { N.sel.w = i; });
        const tg = kid('button', '_n_toggle');
        tg.type = 'button';
        tg.setAttribute('role', 'switch');
        tg.append(kid('span', '', Tx('note_named')), kid('span', '_n_sw'));
        tg.addEventListener('click', (e) => { loud(e); namedSet(!namedGet()); noteTabPaint(box); });
        box._tg = tg;
        box.append(row, box._why, box._tpl.wrap, box._words.wrap, tg, kid('p', '_n_sub', Tx('note_named_sub')));
    }
    function noteTabPaint(box) {
        const { t, w } = N.sel;
        const needs = NOTE_NEEDS_WORD.has(t);
        const pv = noteText(t, needs ? w : 0, true);
        if (box._pv.textContent !== pv) box._pv.textContent = pv;
        box._tpl.list.forEach((b, i) => b.setAttribute('aria-pressed', String(i + 1 === t)));
        box._words.wrap.hidden = !needs;
        box._words.list.forEach((b, i) => b.setAttribute('aria-pressed', String(i + 1 === w)));
        const why = noteReason();
        if (box._why.textContent !== why) box._why.textContent = why;
        box._why.hidden = !why;
        box._go.disabled = !!why || N.busy || (needs && !w);
        box._tg.setAttribute('aria-checked', String(namedGet()));
    }
    nearTab({
        id: 'note', order: 50, side: true, label: () => Tx('note_tab'), avail: () => notesAvail(),
        render(box, fresh) {
            if (fresh) noteTabBuild(box);
            noteTabPaint(box);
        },
    });

    // ---- Подключение к движку ----
    // На первой карте, когда плагины уже загружены: поставить обёртку раньше значит рискнуть тем, что плагин заменит метод целиком
    function wrap(proto, name, after) {
        const orig = proto[name];
        if (typeof orig !== 'function') return;
        proto[name] = function () {
            const r = orig.apply(this, arguments);
            try { after.call(this); } catch (e) { fail(e); }
            return r;
        };
    }
    let hooked = false;
    function hook() {
        if (hooked) return;
        hooked = true;
        wrap(Scene_Map.prototype, 'update', tick);
        wrap(Scene_Map.prototype, 'start', () => { G.sent = null; });
        wrap(Scene_Map.prototype, 'stop', leaveMap);
        // На титульный экран (выход из игры в меню) — выйти из комнаты, чтобы другие не видели призрак, которого уже нет. create, а не start:
        // start ждёт загрузки картинок титула, и всё это время призрак висел бы у других
        if (typeof Scene_Title !== 'undefined') wrap(Scene_Title.prototype, 'create', () => { if (G.on && (G.fp || G.joining)) leaveRoom(); });
        wrap(Spriteset_Map.prototype, 'update', function () { sync(this); });
        // Записки — отдельной обёрткой: sync выходит сразу, когда комнаты нет, а знак от комнаты не зависит (см. noteLive)
        wrap(Spriteset_Map.prototype, 'update', function () { notesSync(this); });
        wrap(Scene_Map.prototype, 'update', notesTick);
        // MZ ищет спрайт под шар через _characterSprites, а призраки там не лежат: подсказываем свои
        const find = Spriteset_Map.prototype.findTargetSprite;
        if (typeof find === 'function') {
            Spriteset_Map.prototype.findTargetSprite = function (target) {
                const r = find.apply(this, arguments);
                if (r || !this.__ghosts) return r;
                for (const g of this.__ghosts.values()) if (g.ghost === target) return g.sprite;
                return r;
            };
        }
        balloonCheck();
        fitTick();
        setInterval(() => { try { nearUi(); } catch (e) { fail(e); } }, 500);
        // Карточка записки: вне карты (меню, бой) Scene_Map.update не идёт, а карточка должна уйти
        setInterval(() => { try { noteCard(); } catch (e) { fail(e); } }, 200);
        setInterval(() => { try { tradeWatch(); } catch (e) { fail(e); } }, 5000);
    }
    const wait = setInterval(() => {
        try {
            if (!engineOk()) return;
            if (!onMap()) return;
            clearInterval(wait);
            hook();
        } catch (e) { clearInterval(wait); fail(e); }
    }, 500);

    window.addEventListener('message', (e) => {
        if (e.source !== window.parent || !e.data || e.data.type !== 'rpg:gh') return;
        try { handle(e.data); } catch (err) { fail(err); }
    });
    // emoteToggle — прежнее имя (проверки и старые вызовы): открывает панель на «Шарах»
    window.__rpgGhostsApi = {
        emote, emoteAvail, emoteToggle: () => nearToggle('b'), phrase, nearAvail, nearButton: coarse, nearToggle, nearOpen: openNear, nearClose: closeNear, nearShown: () => near.open, nearMoved: () => performance.now() - near.moved < 350,
        tradeAvail, tradeOpen, peers: G.peers, roster: () => G.roster.slice(),
        plates: () => [...plates].filter(([, x]) => performance.now() <= x.until).map(([who, x]) => ({ who, text: x.text })),
        statusOf, sheetState, probeQueued: () => probeQueue.length, notesAvail, notes: N,
    };
})();
