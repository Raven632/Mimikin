import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLayer } from '../layers';
import { GUEST_KEYS, PAD_KEYS, primeGuestVideo, useTogetherGuest } from '../together';
import MimicLoader from './MimicLoader';
import { setLevel } from '../soundLevel';
import { IconExit, IconExpand, IconMute, IconSound } from './icons';
import { isOwner } from '../me';

// Гость «Играть вместе» (together.js, useTogetherGuest): на весь экран, как игра в рамке, но без рамки — только поток в <video>.
// Адреса игры и её ключа здесь нет и не бывает. Сверху тонкая строка (прячется через 3 с): игра, у кого она, кто управляет,
// «Попросить управление», звук, во весь экран, «Выйти». Вместо застывшего кадра — плашка: у хозяина меню, пауза, свернул, встала.
// Клавиши — только игровые (GUEST_KEYS), касание картинки — касание в игре, геймпад — по стандартной раскладке. H — спрятать свой
// экран, хозяину не уходит. На телефоне — свои экранные кнопки: крестовина слева, A/B справа и «Меню»
const BAR_MS = 3000;
const LOST_RETRY_MS = 15000;
const TOUCH = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
const DIRS = [['up', 38], ['left', 37], ['right', 39], ['down', 40]];

// Касание по картинке → доли кадра игры (у <video> поля по бокам: object-fit contain). Мимо картинки — null
function frac(v, e) {
  const r = v.getBoundingClientRect();
  const vw = v.videoWidth || 16, vh = v.videoHeight || 9;
  const s = Math.min(r.width / vw, r.height / vh), w = vw * s, h = vh * s;
  const x = (e.clientX - r.left - (r.width - w) / 2) / w, y = (e.clientY - r.top - (r.height - h) / 2) / h;
  return x < 0 || y < 0 || x > 1 || y > 1 ? null : { x, y };
}

// Кнопка экранного пульта: держат — клавиша зажата
const PadBtn = ({ kc, className, label, children, onKey }) => {
  const press = (down) => (e) => { e.preventDefault(); onKey(kc, down); };
  return (
    <button type="button" className={className} aria-label={label} data-kc={kc}
      onPointerDown={(e) => { try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* палец уже отпущен */ } press(true)(e); }}
      onPointerUp={press(false)} onPointerCancel={press(false)} onContextMenu={(e) => e.preventDefault()}>
      {children}
    </button>
  );
};

const TogetherView = ({ how, t, onClose, onSettings }) => {
  const T = t.together;
  const g = useTogetherGuest(how);
  const boxRef = useRef(null);
  const stageRef = useRef(null);
  const videoRef = useRef(null);
  const barRef = useRef(null);
  const [bar, setBar] = useState(true);
  const [muted, setMuted] = useState(false);
  const [needSound, setNeedSound] = useState(false);
  const [volume, setVolume] = useState(1);
  const [hiddenSelf, setHiddenSelf] = useState(false);
  // Попросили управление у этого держателя; сменился держатель — можно просить снова
  const [askedOf, setAskedOf] = useState(null);
  // «Подключиться снова» — для этой пропажи связи (lostAt), через 15 с
  const [retryFor, setRetryFor] = useState(0);
  // Высота верхней строки: плашки («Ваш ход», «Поверните телефон») встают под неё, а не на её кнопки и название игры
  const [barH, setBarH] = useState(0);
  const [portrait, setPortrait] = useState(() => window.innerHeight > window.innerWidth);
  // «Назад» в браузере закрывает; Escape нужен игре — его не перехватываем
  useLayer(boxRef, onClose, { escape: false, trap: false, focus: 'self' });

  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return undefined;
    const measure = () => setBarH(el.offsetHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Видео — то, что «Присоединиться» уже запустило в нажатии (iPhone: звук только так)
  useEffect(() => {
    const v = primeGuestVideo();
    videoRef.current = v;
    stageRef.current?.prepend(v);
    return () => { v.srcObject = null; v.remove(); };
  }, []);
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.srcObject = g.stream || null;
    if (!g.stream) return;
    v.muted = false;
    v.play().then(() => setNeedSound(false)).catch(() => {
      // Браузер не дал звук без нажатия — картинку без звука, а звук — по кнопке
      v.muted = true;
      setNeedSound(true);
      v.play().catch(() => {});
    });
  }, [g.stream]);
  // Громкость — через общий soundLevel.js. Поток хозяина (srcObject) Web Audio не берёт: остаётся volume; на телефоне ползунка
  // нет — там громкость кнопками телефона
  useEffect(() => { setLevel(videoRef.current, volume); }, [volume]);
  const unmute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = false;
    setMuted(false);
    v.play().then(() => setNeedSound(false)).catch(() => {});
  };
  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    if (needSound) return unmute();
    v.muted = !v.muted;
    setMuted(v.muted);
  };

  // Строка сверху прячется через 3 с без движения; пока нет картинки — на виду
  const live = g.phase === 'live' && g.status === 'live';
  useEffect(() => {
    if (!live || !bar) return undefined;
    const timer = setTimeout(() => setBar(false), BAR_MS);
    return () => clearTimeout(timer);
  }, [live, bar]);
  const poke = () => setBar(true);

  // Связь пропала дольше 15 с — «Подключиться снова»
  useEffect(() => {
    if (g.phase !== 'lost' || !g.lostAt) return undefined;
    const at = g.lostAt;
    const timer = setTimeout(() => setRetryFor(at), Math.max(0, LOST_RETRY_MS - (Date.now() - at)));
    return () => clearTimeout(timer);
  }, [g.phase, g.lostAt]);
  const retry = g.phase === 'lost' && !!g.lostAt && retryFor === g.lostAt;

  // Кто управляет: «Вместе» — все; «По очереди» — тот, у кого управление; «Только смотреть» — никто из гостей
  const st = g.st;
  const mode = st?.mode || 'together';
  // «Вдвоём»: управляет только второй герой, остальные гости смотрят
  const mine = mode === 'together' || (mode === 'turns' && st?.holder === g.me) || (mode === 'coop' && st?.holder === g.me);
  const control = mode === 'watch' ? T.mode_watch : mode === 'together' ? T.mode_together
    : mode === 'coop' ? (st?.holder === g.me ? T.coop_you : st?.holder === 'host' ? T.mode_watch : T.coop_by(st?.holderName || ''))
      : st?.holder === g.me ? T.you_control : T.control_by(st?.holderName || '');
  const asked = !mine && askedOf !== null && askedOf === st?.holder;
  const coopMode = mode === 'coop';
  const keyRef = useRef(g.key);
  useEffect(() => { keyRef.current = g.key; });
  const mineRef = useRef(mine);
  useEffect(() => { mineRef.current = mine; if (!mine) g.releaseAll(); }, [mine]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = (kc, down) => { if (mineRef.current || !down) keyRef.current(kc, down); };

  // Клавиатура: только игровые клавиши, без повторов (движок повторяет сам). H — спрятать свой экран
  useEffect(() => {
    const onKey = (e) => {
      // Сочетания браузера (Ctrl+R, ⌘+W) — браузеру; сам Ctrl — игре (пропуск реплик)
      const combo = (e.ctrlKey && e.keyCode !== 17) || e.metaKey || e.altKey;
      if (combo || e.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (e.code === 'KeyH') {
        e.preventDefault();
        if (e.type === 'keydown' && !e.repeat) setHiddenSelf((v) => !v);
        return;
      }
      if (!GUEST_KEYS.has(e.keyCode)) return;
      e.preventDefault();
      if (e.repeat) return;
      poke();
      send(e.keyCode, e.type === 'keydown');
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onKey, true); };
  }, []);

  // Геймпад (стандартная раскладка): кнопки и левый стик — те же клавиши игры
  useEffect(() => {
    let frame = 0;
    let prev = {};
    const loop = () => {
      const pad = navigator.getGamepads ? [...navigator.getGamepads()].find((p) => p && p.mapping === 'standard') : null;
      if (pad) {
        const now = {};
        for (const [n, kc] of Object.entries(PAD_KEYS)) if (pad.buttons[n]?.pressed) now[kc] = true;
        const [ax = 0, ay = 0] = pad.axes || [];
        if (ax < -0.5) now[37] = true;
        if (ax > 0.5) now[39] = true;
        if (ay < -0.5) now[38] = true;
        if (ay > 0.5) now[40] = true;
        for (const kc of Object.keys({ ...prev, ...now })) if (!!now[kc] !== !!prev[kc]) send(Number(kc), !!now[kc]);
        prev = now;
      }
      frame = requestAnimationFrame(loop);
    };
    const start = () => { if (!frame) frame = requestAnimationFrame(loop); };
    window.addEventListener('gamepadconnected', start);
    if (navigator.getGamepads && [...navigator.getGamepads()].some(Boolean)) start();
    return () => { cancelAnimationFrame(frame); window.removeEventListener('gamepadconnected', start); };
  }, []);

  // Касание картинки — касание в игре
  const down = useRef(false);
  const onPointer = (e) => {
    poke();
    const v = videoRef.current;
    if (!v || hiddenSelf || !mineRef.current || e.target.closest?.('button')) return;
    if (e.type === 'pointerdown') {
      const p = frac(v, e);
      if (!p) return;
      down.current = true;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* палец уже отпущен */ }
      g.tap('down', p.x, p.y);
    } else if (down.current) {
      const p = frac(v, e) || { x: 0, y: 0 };
      if (e.type === 'pointermove') g.tap('move', Math.min(1, Math.max(0, p.x)), Math.min(1, Math.max(0, p.y)));
      else { down.current = false; g.tap('up', Math.min(1, Math.max(0, p.x)), Math.min(1, Math.max(0, p.y))); }
    }
  };

  // Свернули (телефон ушёл в фон) — пауза и все кнопки отпущены; вернулись — дальше
  useEffect(() => {
    const onVis = () => {
      const v = videoRef.current;
      if (document.hidden) { g.releaseAll(); v?.pause(); } else v?.play().catch(() => {});
    };
    const onResize = () => setPortrait(window.innerHeight > window.innerWidth);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('resize', onResize);
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('resize', onResize); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fullscreen = () => {
    const box = boxRef.current;
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else box?.requestFullscreen?.().catch(() => {});
  };

  // Что показать поверх картинки
  const end = ['ended', 'kicked', 'denied', 'not-found', 'full', 'slow', 'no-host', 'failed', 'host-left'].includes(g.phase);
  let plate = null;
  if (end) {
    plate = (
      <div className="tg-stage-plate" role="alert" data-phase={g.phase}>
        <b>{T[g.phase === 'host-left' ? 'host_left' : g.phase] || T.ended}</b>
        {g.phase === 'not-found' && <span>{T.not_found_hint}</span>}
        <button type="button" className="meta-status-btn" onClick={onClose}>{T.to_library}</button>
      </div>
    );
  } else if (g.phase === 'no-path') {
    // Дороги нет: причина и один следующий шаг. Владельцу, если дело в посреднике, — кнопка настроек, остальным — «скажите владельцу»
    const fixable = ['none', 'down', 'auth'].includes(g.why);
    const owner = isOwner();
    plate = (
      <div className="tg-stage-plate" role="alert" data-phase="no-path" data-why={g.why}>
        <b>{T.no_path[g.why] || T.no_path.unknown}</b>
        {g.why === 'here' && <span>{T.no_path.other_net}</span>}
        {fixable && !owner && <span>{T.check.tell}</span>}
        <div className="tg-stage-btns">
          <button type="button" className="meta-status-btn" onClick={() => { setRetryFor(0); g.retry(); }}>{T.reconnect}</button>
          {fixable && owner && onSettings && <button type="button" className="meta-status-btn" onClick={onSettings}>{T.no_path.set}</button>}
          <button type="button" className="meta-status-btn subtle" onClick={onClose}>{T.to_library}</button>
        </div>
      </div>
    );
  } else if (g.phase === 'joining' || g.phase === 'connecting' || g.phase === 'knock' || g.phase === 'wait-host') {
    const text = g.phase === 'knock' ? T.waiting_knock : g.phase === 'wait-host' ? T.waiting_host : T.connecting;
    plate = <div className="tg-stage-plate" role="status" data-phase={g.phase}><MimicLoader size={32}><span>{text}</span></MimicLoader></div>;
  } else if (g.phase === 'lost') {
    plate = (
      <div className="tg-stage-plate" role="status" data-phase="lost">
        <MimicLoader size={32}><span>{T.lost}</span></MimicLoader>
        {retry && <button type="button" className="meta-status-btn" onClick={() => { setRetryFor(0); g.retry(); }}>{T.reconnect}</button>}
      </div>
    );
  } else if (g.status !== 'live') {
    plate = (
      <div className={`tg-stage-plate${g.status === 'ended' ? '' : ' soft'}`} role="status" data-status={g.status}>
        <b>{g.status === 'ended' ? T.ended : T.status[g.status]}</b>
        {g.status === 'ended' && <button type="button" className="meta-status-btn" onClick={onClose}>{T.to_library}</button>}
      </div>
    );
  }

  return (
    <div ref={boxRef} className={`tg-view${bar ? ' bar' : ''}${TOUCH ? ' touch' : ''}`} tabIndex={-1} style={{ '--tg-bar-h': `${barH}px` }} onPointerMove={poke} role="application" aria-label={T.title}>
      <div ref={stageRef} className={`tg-stage${g.status === 'live' && g.phase === 'live' ? '' : ' dim'}`}
        onPointerDown={onPointer} onPointerMove={onPointer} onPointerUp={onPointer} onPointerCancel={onPointer} onContextMenu={(e) => e.preventDefault()}>
        {plate}
      </div>

      <header ref={barRef} className="tg-bar" onPointerDown={poke}>
        <p className="tg-bar-what">
          {g.info && <b className="tg-bar-game">{g.info.title}</b>}
          {g.info?.host && <span className="tg-bar-host">{g.info.host}</span>}
        </p>
        {g.phase === 'live' && <span className={`tg-bar-control${mine ? ' mine' : ''}`} data-control={mode}>{control}</span>}
        {g.phase === 'live' && mode === 'turns' && !mine && (
          <button type="button" className="meta-status-btn subtle" disabled={asked} onClick={() => { setAskedOf(st?.holder ?? null); g.askControl(); }}>{asked ? T.asked : T.ask_control}</button>
        )}
        <span className="tg-bar-sound">
          <button type="button" className="tg-bar-btn" onClick={toggleMute} aria-label={muted || needSound ? T.unmute : T.mute} data-tip={muted || needSound ? T.unmute : T.mute}>{muted || needSound ? <IconMute /> : <IconSound />}</button>
          {!TOUCH && <input type="range" className="tg-volume" min="0" max="1" step="0.05" value={volume} aria-label={T.volume} onChange={(e) => setVolume(Number(e.target.value))} />}
        </span>
        {document.fullscreenEnabled && <button type="button" className="tg-bar-btn" onClick={fullscreen} aria-label={T.fullscreen} data-tip={T.fullscreen}><IconExpand /></button>}
        <button type="button" className="meta-status-btn subtle tg-leave" onClick={onClose}><IconExit />{T.leave}</button>
      </header>

      {/* Плашки под верхней строкой в одном столбце: друг на друга и на кнопки не наезжают */}
      <div className="tg-notes">
        {coopMode && mine && g.turn && g.phase === 'live' && <p className="tg-turn" role="status">{T.coop_your_turn}</p>}
        {TOUCH && portrait && g.phase === 'live' && <p className="tg-rotate">{T.rotate}</p>}
      </div>
      {needSound && g.phase === 'live' && <button type="button" className="meta-status-btn tg-sound-on" onClick={unmute}><IconSound />{T.sound_on}</button>}

      {TOUCH && g.phase === 'live' && (
        <div className={`tg-pad${mine ? '' : ' off'}`} aria-hidden={!mine}>
          <div className="tg-cross">
            {DIRS.map(([dir, kc]) => <PadBtn key={dir} kc={kc} className={`tg-dir ${dir}`} label={dir} onKey={send}><span /></PadBtn>)}
          </div>
          <div className="tg-ab">
            {/* Меню игры во «Вдвоём» — только у хозяина: второму Esc значит «встать рядом с героем», это кнопка B */}
            {!coopMode && <PadBtn kc={27} className="tg-menu" label={T.pad_menu} onKey={send}>{T.pad_menu}</PadBtn>}
            <PadBtn kc={88} className="tg-b" label="B" onKey={send}>B</PadBtn>
            <PadBtn kc={13} className="tg-a" label="A" onKey={send}>A</PadBtn>
          </div>
          {!mine && <p className="tg-pad-off">{mode === 'watch' ? T.mode_watch : coopMode ? T.coop_by(st?.holderName || '') : T.pad_off(st?.holderName || '')}</p>}
        </div>
      )}

      {hiddenSelf && (
        <button type="button" className="tg-hide" onClick={() => setHiddenSelf(false)}><span>{T.hidden_self}</span></button>
      )}
    </div>
  );
};

export default TogetherView;
