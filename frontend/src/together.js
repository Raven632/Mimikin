import { useCallback, useEffect, useRef, useState } from 'react';
import { socket } from './socket';
import { iceServers } from './iceServers';
import { FAIL_MS, pathWhy, typeOf } from './pathCheck';
import { sendInvite } from './invites';

// «Играть вместе» (сервер: api/src/routes/together.js, у игры: api/public/together-host.js). Хозяин — вкладка с игрой: игра в
// рамке сама шлёт картинку и звук гостям (WebRTC), а эта страница только пересылает знакомство между рамкой (postMessage) и
// сервером (socket.io) — useTogetherHost. Гость — страница библиотеки без игры: поток в <video> и свои нажатия по каналу данных —
// useTogetherGuest. Адреса игры и её ключа гость не получает никогда.

// Ответ сервера по сокету, не дольше ms: сервер не ответил — { error: 'timeout' }, никто не ждёт вечно
export const ask = (event, data, ms = 8000) => new Promise((resolve) => {
  socket.timeout(ms).emit(event, data, (err, res) => resolve(err ? { error: 'timeout' } : res || {}));
});

export { iceServers, FAIL_MS, pathWhy, typeOf };

const hasTurn = (list) => list.some((s) => [].concat(s.urls || []).some((u) => /^turns?:/i.test(u)));

// ============================================================================
// Хозяин
// ============================================================================
// Комната на эту вкладку с игрой: открывается по «Играть вместе» (окно игры, меню ⚙ в игре) или когда своё второе устройство
// просит подключиться (together-wanted). Закрывается с рамкой: вышли из игры — гостям «Игра закончилась»
export function useTogetherHost({ game, frameRef, origin, labels }) {
  const [room, setRoom] = useState(null);         // { room, token, code, codeUntil, ice }
  const [st, setSt] = useState(null);             // { mode, holder, holderName, guestMenu, guests: [...] }
  const [knocks, setKnocks] = useState([]);       // [{ knock, name, device }]
  const [asks, setAsks] = useState([]);           // [{ peer, name }]
  const [quality, setQuality] = useState({});     // номер гостя → ok | weak | relay | failed…
  const [why, setWhy] = useState({});             // номер гостя → почему не подключился (none | down | auth | here | there | unknown)
  const [error, setError] = useState('');
  const [joined, setJoined] = useState([]);       // своё устройство только что вошло: [{ peer, device }] — на 4 секунды
  // «Вдвоём»: подходит ли эта игра (ok: null — игра ещё грузится, why — engine | plugin) и почему режим выключился сам (notice)
  const [coop, setCoop] = useState({ ok: null, why: '', notice: '', pad: '' });
  const labelsRef = useRef(labels);
  const setModeRef = useRef(null);
  const roomRef = useRef(null);
  const sameRef = useRef({});                     // номер гостя → своё ли устройство
  const stRef = useRef(null);
  useEffect(() => { roomRef.current = room; }, [room]);
  useEffect(() => { stRef.current = st; }, [st]);
  useEffect(() => { labelsRef.current = labels; }, [labels]);

  const toFrame = useCallback((m) => {
    frameRef.current?.contentWindow?.postMessage({ type: 'rpg:tg', ...m }, origin);
  }, [frameRef, origin]);
  // down — владелец посредника задал, но вход не выдан: рамка по нему скажет «посредник не отвечает», а не «посредника нет»
  const configOf = (r) => ({ what: 'config', ice: iceServers(r.ice), down: !!r.ice?.turnError, fps60: !!r.ice?.fps60, fps60Set: !!r.ice?.fps60Set });
  const rulesOf = (s) => ({ what: 'rules', mode: s?.mode || 'together', holder: s?.holder || 'host', guestMenu: !!s?.guestMenu, labels: labelsRef.current });
  // Рамке — как искать дорогу и правила. Рамка перезагрузилась (игра встала, «Перезапустить») — и всех гостей заново
  const primeFrame = useCallback((r, s, withPeers) => {
    toFrame(configOf(r));
    toFrame(rulesOf(s));
    toFrame({ what: 'caps?' });
    if (withPeers) for (const g of s?.guests || []) toFrame({ what: 'peer', peer: g.id, same: !!sameRef.current[g.id] });
  }, [toFrame]);

  const opening = useRef(null);
  const start = useCallback(() => {
    if (roomRef.current) return Promise.resolve(roomRef.current);
    if (opening.current) return opening.current;
    setError('');
    opening.current = ask('tg:host', { game: game.id }).then((r) => {
      opening.current = null;
      if (r.error) { setError(r.error); return null; }
      const { mode, holder, holderName, guestMenu, guests, ...rest } = r;
      const s = { mode, holder, holderName, guestMenu, guests };
      roomRef.current = rest;
      setRoom(rest);
      setSt(s);
      primeFrame(rest, s, false);
      return rest;
    });
    return opening.current;
  }, [game.id, primeFrame]);

  const end = useCallback(() => {
    const r = roomRef.current;
    if (!r) return;
    socket.emit('tg:end', { room: r.room });
    toFrame({ what: 'end' });
    roomRef.current = null;
    setRoom(null); setSt(null); setKnocks([]); setAsks([]); setQuality({}); setWhy({});
  }, [toFrame]);

  useEffect(() => {
    const mine = (m) => m && roomRef.current && m.room === roomRef.current.room;
    const onPeer = (m) => {
      if (!mine(m)) return;
      // Тот же гость заново («Подключиться снова») — не новость
      if (m.same && !(m.peer in sameRef.current)) {
        setJoined((list) => [...list, { peer: m.peer, device: m.device }]);
        setTimeout(() => setJoined((list) => list.filter((j) => j.peer !== m.peer)), 4000);
      }
      sameRef.current[m.peer] = !!m.same;
      toFrame({ what: 'peer', peer: m.peer, same: !!m.same });
    };
    const onLeft = (m) => { if (mine(m)) { toFrame({ what: 'left', peer: m.peer }); setQuality((q) => { const n = { ...q }; delete n[m.peer]; return n; }); setWhy((w) => { const n = { ...w }; delete n[m.peer]; return n; }); } };
    // Новый вход посредника (на середине срока или после правки в настройках): комнате и рамке — рамка применит его к живым связям
    const onIce = (m) => {
      if (!mine(m) || !m.ice) return;
      roomRef.current = { ...roomRef.current, ice: m.ice };
      setRoom(roomRef.current);
      toFrame(configOf(roomRef.current));
    };
    const onSignal = (m) => { if (mine(m)) toFrame({ what: 'signal', from: m.from, data: m.data }); };
    const onState = (m) => {
      if (!mine(m)) return;
      const s = { ...m };
      delete s.room;
      setSt(s);
      toFrame(rulesOf(s));
      setAsks((list) => list.filter((a) => s.guests.some((g) => g.id === a.peer) && s.holder !== a.peer));
    };
    const onKnock = (m) => { if (mine(m)) setKnocks((list) => [...list.filter((k) => k.knock !== m.knock), { knock: m.knock, name: m.name, device: m.device }]); };
    const onKnockGone = (m) => { if (mine(m)) setKnocks((list) => list.filter((k) => k.knock !== m.knock)); };
    const onAsk = (m) => { if (mine(m)) setAsks((list) => [...list.filter((a) => a.peer !== m.peer), { peer: m.peer, name: m.name }]); };
    // Комнату закрыл сервер (пропал доступ, сокет не вернулся вовремя)
    const onEnd = (m) => {
      if (!mine(m)) return;
      toFrame({ what: 'end' });
      roomRef.current = null;
      setRoom(null); setSt(null); setKnocks([]); setAsks([]); setQuality({}); setWhy({});
      if (m.why !== 'ended' && m.why !== 'replaced') setError(m.why || 'ended');
    };
    // Своё второе устройство просит подключиться («Подключиться» на главной) — открываем комнату сами, без вопросов. Только на
    // видимой вкладке: свёрнутая игру не рисует, а открытых вкладок с этой игрой может быть несколько. Свёрнутую развернули,
    // пока устройство ждёт (сервер — 30 с, WANT_TTL), — открываем тогда
    let wantedAt = 0;
    const onWanted = (m) => {
      if (m?.game !== game.id || roomRef.current) return;
      if (document.visibilityState === 'visible') start(); else wantedAt = Date.now();
    };
    const onShown = () => {
      if (document.visibilityState !== 'visible' || !wantedAt) return;
      const fresh = Date.now() - wantedAt < 30e3;
      wantedAt = 0;
      if (fresh && !roomRef.current) start();
    };
    document.addEventListener('visibilitychange', onShown);
    // Сокет переподключился (сеть моргнула): та же комната — поток у гостей и не прерывался
    const onConnect = () => {
      const r = roomRef.current;
      if (!r) return;
      ask('tg:host', { game: game.id, room: r.room, token: r.token }).then((x) => {
        if (x.error) { onEnd({ room: r.room, why: x.error }); return; }
        if (x.room !== r.room) {
          // Прежней комнаты уже нет: новая, гостей позовут заново
          toFrame({ what: 'end' });
          const { mode, holder, holderName, guestMenu, guests, ...rest } = x;
          roomRef.current = rest;
          setRoom(rest);
          setSt({ mode, holder, holderName, guestMenu, guests });
          primeFrame(rest, { mode, holder, guestMenu, guests }, false);
        }
      });
    };
    socket.on('tg:peer', onPeer);
    socket.on('tg:left', onLeft);
    socket.on('tg:ice', onIce);
    socket.on('tg:signal', onSignal);
    socket.on('tg:state', onState);
    socket.on('tg:knock', onKnock);
    socket.on('tg:knock-gone', onKnockGone);
    socket.on('tg:ask', onAsk);
    socket.on('tg:end', onEnd);
    socket.on('together-wanted', onWanted);
    socket.on('connect', onConnect);
    // Из рамки — только знакомство и как идёт связь; всё остальное от игры не принимаем
    const onMessage = (e) => {
      if (e.origin !== origin || e.source !== frameRef.current?.contentWindow || e.data?.type !== 'rpg:tg') return;
      const r = roomRef.current;
      if (!r) return;
      const m = e.data;
      if (m.what === 'signal' && typeof m.to === 'string') socket.emit('tg:signal', { room: r.room, to: m.to, data: m.data });
      else if (m.what === 'quality' && typeof m.peer === 'string' && typeof m.q === 'string') {
        setQuality((q) => ({ ...q, [m.peer]: m.q.slice(0, 20) }));
        // Причина — только известные слова: страница игры чужая
        setWhy((w) => ({ ...w, [m.peer]: m.q === 'failed' && /^(none|down|auth|here|there|unknown)$/.test(m.why) ? m.why : '' }));
      }
      else if (m.what === 'caps') setCoop((c) => ({ ...c, ok: m.coop === true ? true : m.coop === false ? false : null, why: typeof m.why === 'string' ? m.why.slice(0, 20) : '' }));
      // Второй геймпад у компьютера: none — не найден, wait — ждёт нажатия, on — играет вторым героем
      else if (m.what === 'pad') setCoop((c) => ({ ...c, pad: ['none', 'wait', 'on'].includes(m.s) ? m.s : '' }));
      // Игра сама выключила «Вдвоём» (ошибка в игре, плагин): возвращаем «Вместе» и говорим, почему
      else if (m.what === 'coop-off') {
        setCoop((c) => ({ ...c, notice: typeof m.why === 'string' ? m.why.slice(0, 20) : 'error', ...(m.why === 'engine' || m.why === 'plugin' ? { ok: false, why: m.why } : {}) }));
        if (stRef.current?.mode === 'coop') setModeRef.current?.({ mode: 'together' });
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      socket.off('tg:peer', onPeer);
      socket.off('tg:left', onLeft);
      socket.off('tg:ice', onIce);
      socket.off('tg:signal', onSignal);
      socket.off('tg:state', onState);
      socket.off('tg:knock', onKnock);
      socket.off('tg:knock-gone', onKnockGone);
      socket.off('tg:ask', onAsk);
      socket.off('tg:end', onEnd);
      socket.off('together-wanted', onWanted);
      socket.off('connect', onConnect);
      document.removeEventListener('visibilitychange', onShown);
      window.removeEventListener('message', onMessage);
    };
  }, [game.id, origin, frameRef, toFrame, start, primeFrame]);
  // Вышли из игры (рамку закрыли) — комнаты нет: гостям «Игра закончилась»
  useEffect(() => () => {
    const r = roomRef.current;
    if (r) socket.emit('tg:end', { room: r.room });
  }, []);

  const roomId = room?.room;
  const act = useCallback((event, data = {}) => (roomId ? ask(event, { room: roomId, ...data }) : Promise.resolve({ error: 'no-room' })), [roomId]);
  const setMode = (patch) => {
    // Сразу у себя и у игры: ответ сервера придёт тем же tg:state
    const next = { ...stRef.current, ...patch };
    setSt(next);
    toFrame(rulesOf(next));
    return act('tg:mode', patch);
  };
  useEffect(() => { setModeRef.current = setMode; });
  return {
    room, st, knocks, asks, quality, why, error, joined, start, end, coop,
    clearCoopNotice: () => setCoop((c) => ({ ...c, notice: '' })),
    // Рамка загрузилась заново (перезапуск после остановки игры) — гостей заводим снова
    frameLoaded: () => { if (roomRef.current) primeFrame(roomRef.current, stRef.current, true); },
    newCode: () => act('tg:code').then((r) => { if (r.code) setRoom((x) => (x ? { ...x, code: r.code, codeUntil: r.codeUntil } : x)); }),
    people: () => act('tg:people'),
    // Своё второе устройство — tg:invite; человека зовёт inv:send от имени этой комнаты (сервер пускает в неё по приглашению 15 минут)
    invite: (person) => (person === 'self' ? act('tg:invite', { person }) : roomId ? sendInvite({ to: person, game: game.id, kind: 'together', room: roomId }) : Promise.resolve({ error: 'no-room' })),
    admit: (knock) => { setKnocks((list) => list.filter((k) => k.knock !== knock)); return act('tg:admit', { knock }); },
    deny: (knock) => { setKnocks((list) => list.filter((k) => k.knock !== knock)); return act('tg:deny', { knock }); },
    kick: (peer) => act('tg:kick', { peer }),
    setMode,
    give: (peer) => { setAsks((list) => list.filter((a) => a.peer !== peer)); return setMode({ mode: 'turns', holder: peer }); },
    takeBack: () => setMode({ holder: 'host' }),
    dismissAsk: (peer) => setAsks((list) => list.filter((a) => a.peer !== peer)),
    clearError: () => setError(''),
  };
}

// ============================================================================
// Гость
// ============================================================================
// Одно <video> на страницу. iPhone пускает звук только из нажатия: «Присоединиться» зовёт primeGuestVideo() прямо в обработчике
// нажатия, и потом это же видео играет со звуком. Без нажатия (ссылка ?join=) — без звука и кнопка «Включить звук»
let guestVideo = null;
export function primeGuestVideo() {
  if (!guestVideo) {
    guestVideo = document.createElement('video');
    guestVideo.setAttribute('playsinline', '');
    guestVideo.playsInline = true;
    guestVideo.autoplay = true;
    guestVideo.className = 'tg-video';
  }
  guestVideo.play?.()?.catch?.(() => {});
  return guestVideo;
}

// Клавиши, что гость шлёт хозяину: только игровые (их же пускает together-host.js). Наши горячие клавиши — никогда
export const GUEST_KEYS = new Set([13, 27, 32, 16, 17, 33, 34, 37, 38, 39, 40, 81, 87, 88, 90]);
// Геймпад в стандартной раскладке → клавиши игры, как у движка: A — ok, B — назад, X — Shift, Y — меню, LB/RB — листать,
// крестовина и левый стик — стрелки
export const PAD_KEYS = { 0: 13, 1: 88, 2: 16, 3: 27, 4: 33, 5: 34, 12: 38, 13: 40, 14: 37, 15: 39 };
const STATUSES = ['live', 'menu', 'paused', 'hidden', 'crashed', 'ended'];

// how — { code } | { room } | { own: игра }. phase: joining → knock | wait-host → connecting → live; lost — связь пропала;
// no-path — дороги нет (причина в why); host-left — хозяин пропал из сети; ended | denied | not-found | full | slow | failed — конец
export function useTogetherGuest(how) {
  const [phase, setPhase] = useState('joining');
  const [info, setInfo] = useState(null);         // { room, member, title, host, game }
  const [st, setSt] = useState(null);             // состояние комнаты (режим, кто управляет)
  const [status, setStatus] = useState('live');   // что у хозяина: меню, пауза, свернул, встала
  const [turn, setTurn] = useState(false);        // «Вдвоём»: в бою сейчас выбирают за героев этого гостя
  const [stream, setStream] = useState(null);
  const [lostAt, setLostAt] = useState(0);
  const [why, setWhy] = useState('');           // no-path: none | down | auth | here | there | unknown
  // relay/down — есть ли посредник и выдан ли вход; local/remote/auth — что видно у этого соединения; tries — автоповторы с последнего
  // успеха; live — поток уже шёл; waitT — ждём предложение хозяина, giveT — ждём, пока соединение поднимется
  const ref = useRef({ pc: null, dc: null, fast: null, ms: null, info: null, chain: Promise.resolve(), ice: [], relay: false, down: false, local: new Set(), remote: new Set(), auth: false, tries: 0, live: false, waitT: 0, giveT: 0, offers: 0 });
  const retryRef = useRef(null);
  const held = useRef(new Set());
  const touching = useRef(false);               // палец на экране: сверка «что зажато» говорит об этом хозяину
  const seq = useRef(0);
  const move = useRef({ raf: 0, m: null, at: null });   // at — где палец был в последний раз (для «отпустил» при уходе со страницы)

  // Клавиши и движение пальца — по быстрому каналу (без порядка, пакет живёт 150 мс), пока он не открылся — по обычному. Касание
  // и отпускание пальца (reliable) — только по обычному: потерянное «отпустил» оставило бы у хозяина зажатое касание. Номер
  // сообщения: хозяин не даст старому перебить новое
  const send = useCallback((m, reliable) => {
    const { fast, dc } = ref.current;
    const ch = !reliable && fast && fast.readyState === 'open' ? fast : dc?.readyState === 'open' ? dc : fast;
    if (ch && ch.readyState === 'open') { try { ch.send(JSON.stringify({ ...m, n: ++seq.current })); } catch { /* канал закрылся */ } }
  }, []);
  const key = useCallback((kc, down) => {
    if (!GUEST_KEYS.has(kc)) return;
    if (down) { if (held.current.has(kc)) return; held.current.add(kc); } else if (!held.current.delete(kc)) return;
    send({ k: kc, d: down ? 1 : 0 });
  }, [send]);
  const releaseAll = useCallback(() => { for (const kc of [...held.current]) key(kc, false); }, [key]);

  useEffect(() => {
    let alive = true;
    const r = ref.current;
    const signal = (data) => { if (r.info) socket.emit('tg:signal', { room: r.info.room, data }); };
    const closePc = () => { try { r.pc?.close(); } catch { /* */ } r.pc = null; r.dc = null; r.fast = null; r.ms = null; clearTimeout(r.giveT); r.giveT = 0; };
    const setIce = (ice) => {
      r.ice = iceServers(ice);
      r.relay = hasTurn(r.ice);
      r.down = !!ice?.turnError;
    };
    // Предложения хозяина нет дольше FAIL_MS — «игра на другом устройстве не ответила» вместо вечного «подключаемся». Считаем
    // предложения: пришло новое — сдаваться рано
    const armWait = () => {
      clearTimeout(r.waitT);
      const seen = r.offers;
      r.waitT = setTimeout(() => { if (alive && r.offers === seen) fail('no-host'); }, FAIL_MS);
    };
    const askAgain = () => { if (!r.info) return; armWait(); ask('tg:again', { room: r.info.room }); };
    retryRef.current = () => { if (!r.info) return; r.tries = 0; setWhy(''); setLostAt(0); setPhase('connecting'); askAgain(); };
    // Соединение не поднялось за FAIL_MS или упало. Причина дороги не улучшится от повтора — повторяем один раз, только если причина
    // неизвестна или поток уже шёл (моргнула сеть, переключили Wi-Fi на мобильную). Дальше — плашка с причиной
    const giveUp = (pc) => {
      if (!alive || r.pc !== pc || pc.connectionState === 'connected') return;
      clearTimeout(r.giveT); r.giveT = 0;
      const w = pathWhy(r);
      if (r.tries < 1 && (w === 'unknown' || r.live)) { r.tries++; setPhase('lost'); setLostAt(Date.now()); askAgain(); } else { setWhy(w); setPhase('no-path'); }
    };
    const admitted = (v) => {
      r.info = { room: v.room, member: v.member, token: v.token, title: v.title, host: v.host, game: v.game };
      setIce(v.ice);
      setInfo(r.info);
      armWait();
      if (v.state) setSt(v.state);
      setPhase('connecting');
    };
    const fail = (reason) => { if (alive) { closePc(); clearTimeout(r.waitT); setPhase(reason); } };
    const join = () => ask('tg:join', how, 10000).then((v) => {
      if (!alive) return;
      if (v.error) return fail(v.error === 'timeout' ? 'failed' : v.error);
      if (v.wait) return setPhase(v.wait === 'knock' ? 'knock' : 'wait-host');
      admitted(v);
    });
    // Предложение хозяина — новая связь (и после «Подключиться снова», и когда игра у хозяина перезапустилась)
    const onSignal = (m) => {
      if (!r.info || m?.room !== r.info.room || m.from !== 'host' || !m.data || typeof m.data !== 'object') return;
      const data = m.data;
      r.chain = r.chain.then(async () => {
        if (data.sdp?.type === 'offer' && typeof data.sdp.sdp === 'string') {
          closePc();
          r.offers++;
          clearTimeout(r.waitT);
          setPhase((p) => (p === 'no-host' ? 'connecting' : p));
          r.local = new Set(); r.remote = new Set(); r.auth = false;
          const pc = r.pc = new RTCPeerConnection({ iceServers: r.ice });
          pc.onicecandidate = (e) => { if (e.candidate) r.local.add(typeOf(e.candidate)); signal({ candidate: e.candidate ? e.candidate.toJSON() : null }); };
          // Посредник отказал во входе (401) — это отдельная причина
          pc.onicecandidateerror = (e) => { if (e.errorCode === 401) r.auth = true; };
          r.giveT = setTimeout(() => giveUp(pc), FAIL_MS);
          // Звук и картинка идут разными потоками (так браузер не подгоняет картинку под звук и не копит задержку): собираем свой
          pc.ontrack = (e) => {
            if (!alive || r.pc !== pc) return;
            r.ms = new MediaStream([...(r.ms ? r.ms.getTracks() : []), e.track]);
            setStream(r.ms);
          };
          pc.ondatachannel = (e) => {
            if (e.channel.label === 'fast') { r.fast = e.channel; return; }
            r.dc = e.channel;
            r.dc.onmessage = (ev) => {
              let x;
              try { x = JSON.parse(typeof ev.data === 'string' && ev.data.length < 256 ? ev.data : 'null'); } catch { return; }
              // Страница игры у хозяина — чужой код: берём только известные состояния
              if (x && STATUSES.includes(x.st) && alive) setStatus(x.st);
              if (x && alive) setTurn(x.coop === 'you');
            };
          };
          pc.onconnectionstatechange = () => {
            if (!alive || r.pc !== pc) return;
            if (pc.connectionState === 'connected') {
              clearTimeout(r.giveT); r.giveT = 0;
              r.tries = 0; r.live = true;
              setWhy('');
              // no-host тоже: игра у хозяина грузилась дольше FAIL_MS, плашка «не ответила» стояла, а предложение пришло позже
              setPhase((p) => (['connecting', 'lost', 'no-path', 'no-host'].includes(p) ? 'live' : p));
              setLostAt(0);
            }
            if (pc.connectionState === 'disconnected') {
              setPhase((p) => (p === 'live' || p === 'connecting' ? 'lost' : p));
              setLostAt((t) => t || Date.now());
              if (!r.giveT) r.giveT = setTimeout(() => giveUp(pc), FAIL_MS);
            }
            if (pc.connectionState === 'failed') giveUp(pc);
          };
          await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp.sdp });
          await pc.setLocalDescription(await pc.createAnswer());
          signal({ sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
        } else if (data.candidate && typeof data.candidate === 'object' && r.pc) {
          r.remote.add(typeOf(data.candidate));
          await r.pc.addIceCandidate(data.candidate).catch(() => {});
        }
      }).catch(() => {});
    };
    const onAdmitted = (v) => { if (alive && !r.info) admitted(v); };
    const onDenied = (m) => { if (!r.info) fail(m?.why === 'denied' ? 'denied' : m?.why === 'full' ? 'full' : m?.why === 'no-host' ? 'no-host' : 'not-found'); };
    const onState = (m) => { if (r.info && m?.room === r.info.room) { const s = { ...m }; delete s.room; setSt(s); } };
    const onEnd = (m) => {
      if (!r.info || m?.room !== r.info.room) return;
      closePc();
      clearTimeout(r.waitT);
      setStream(null);
      setPhase(m.why === 'kicked' ? 'kicked' : m.why === 'host-left' ? 'host-left' : 'ended');
    };
    // Новый вход посредника: живому соединению — через setConfiguration (так велит Cloudflare), следующему — через r.ice
    const onIce = (m) => {
      if (!r.info || m?.room !== r.info.room || !m.ice) return;
      setIce(m.ice);
      try { r.pc?.setConfiguration({ ...r.pc.getConfiguration(), iceServers: r.ice }); } catch { /* старый браузер: возьмёт следующее соединение */ }
    };
    // Сокет переподключился: тот же участник, поток не трогаем
    const onConnect = () => {
      if (!r.info) return;
      ask('tg:rejoin', { room: r.info.room, member: r.info.member, token: r.info.token }).then((v) => { if (v.error && alive) onEnd({ room: r.info.room, why: 'ended' }); });
    };
    socket.on('tg:signal', onSignal);
    socket.on('tg:admitted', onAdmitted);
    socket.on('tg:denied', onDenied);
    socket.on('tg:state', onState);
    socket.on('tg:end', onEnd);
    socket.on('tg:ice', onIce);
    socket.on('connect', onConnect);
    join();
    return () => {
      alive = false;
      socket.off('tg:signal', onSignal);
      socket.off('tg:admitted', onAdmitted);
      socket.off('tg:denied', onDenied);
      socket.off('tg:state', onState);
      socket.off('tg:end', onEnd);
      socket.off('tg:ice', onIce);
      socket.off('connect', onConnect);
      clearTimeout(r.waitT);
      if (r.info) socket.emit('tg:leave', { room: r.info.room });
      else socket.emit('tg:leave', { room: '' });
      closePc();
    };
  }, [how]);

  // Что зажато — раз в 250 мс: потерянное отпускание хозяин отпустит сам. Ушли со страницы — отпускаем всё, и клавиши, и палец
  // (по надёжному каналу, как обычное «отпустил»)
  useEffect(() => {
    const mv = move.current;
    const timer = setInterval(() => send({ held: [...held.current], touching: touching.current }), 250);
    const onBlur = () => {
      releaseAll();
      if (mv.raf) { cancelAnimationFrame(mv.raf); mv.raf = 0; }
      mv.m = null;
      if (touching.current) { touching.current = false; send({ t: 'up', x: mv.at?.[0] ?? 0, y: mv.at?.[1] ?? 0 }, true); }
    };
    window.addEventListener('blur', onBlur);
    return () => {
      clearInterval(timer);
      window.removeEventListener('blur', onBlur);
      if (mv.raf) { cancelAnimationFrame(mv.raf); mv.raf = 0; }
    };
  }, [send, releaseAll]);

  return {
    phase, why, info, st, status, turn, stream, lostAt, key, releaseAll,
    // Движение пальца — не чаще раза за кадр экрана и только последнее место: остальное хозяину не нужно
    tap: (t, x, y) => {
      const mv = move.current;
      mv.at = [x, y];
      if (t === 'move') {
        mv.m = { t, x, y };
        if (!mv.raf) mv.raf = requestAnimationFrame(() => { mv.raf = 0; if (mv.m) send(mv.m); mv.m = null; });
        return;
      }
      if (mv.raf) { cancelAnimationFrame(mv.raf); mv.raf = 0; }
      mv.m = null;
      touching.current = t === 'down';
      send({ t, x, y }, true);
    },
    askControl: () => (ref.current.info ? ask('tg:ask', { room: ref.current.info.room }) : null),
    // «Подключиться снова»: новая попытка с чистого счёта
    retry: () => { retryRef.current?.(); },
    me: info?.member || '',
  };
}

// ============================================================================
// Приглашения
// ============================================================================
// «<Хозяин> зовёт играть»: последнее приглашение, пока не истекло (2 минуты). Нет — убирает его
export function useTogetherInvite() {
  const [invite, setInvite] = useState(null);
  useEffect(() => {
    const onInvite = (m) => {
      if (!m || typeof m.room !== 'string' || typeof m.title !== 'string') return;
      setInvite({ room: m.room, game: String(m.game || ''), title: m.title.slice(0, 200), host: String(m.host || '').slice(0, 80), own: !!m.own, until: Number(m.until) || Date.now() + 120e3 });
    };
    socket.on('together-invite', onInvite);
    return () => socket.off('together-invite', onInvite);
  }, []);
  useEffect(() => {
    if (!invite) return undefined;
    const timer = setTimeout(() => setInvite(null), Math.max(0, invite.until - Date.now()));
    return () => clearTimeout(timer);
  }, [invite]);
  return [invite, () => setInvite(null)];
}

// Код, как его ввели: заглавные, без пробелов и дефисов; 0/O/1/I в коде не бывает
export const cleanCode = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
